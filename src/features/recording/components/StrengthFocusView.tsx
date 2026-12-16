import { useMemo } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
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
import { Button } from '@/shared/ui/Button';
import { useGestureCallback } from '@/shared/ui/useGestureCallback';
import { useBottomClearance } from '@/shared/ui/tabBarClearance';
import { formatDecimalTrimmed } from '@/shared/format/number';
import type { FocusNames } from '@/features/recording/lib/strengthFocus';
import { holdClock } from '@/features/recording/lib/strengthSetColumns';
import { colors, darkColors, layout, spacing, typography } from '@/theme';

import { StrengthEquipmentDrawing } from './StrengthEquipmentDrawing';
import { RestAdjust } from './StrengthNowBar';

/** How far a horizontal swipe has to travel to move on. */
const SWIPE_DISTANCE = 80;

const clock = (seconds: number) => holdClock(Math.max(0, Math.ceil(seconds)));

/** The scale of the body pair beside the set in hand. */
const BODY_SCALE = 0.25;

/** The value a stepper changes: the load, the repetitions or the length of a hold. */
export type FocusStepField = 'weight' | 'reps' | 'time';

interface StrengthFocusViewProps {
  /** The engine's focus read. The view keeps none of it. */
  focus: FfiFocusState;
  names: FocusNames;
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
  onFinish: () => void;
  onAddExercise: () => void;
  /** Back was pressed: show the list again. */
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
    <Text
      testID={testID}
      numberOfLines={1}
      style={[styles.neighbour, { color: palette.textSecondary }]}
    >
      {`${label}: ${name} · ${progress}`}
    </Text>
  );
}

/**
 * The session read at arm's length: the exercise and set in hand large with a stepper for each of
 * its values, the rest counting down where it can be read from a distance, and the exercises either
 * side small. A swipe to the left moves on, as does the button, which is the way for anyone who
 * cannot swipe. With no set left it offers the finish, and with none listed the first exercise.
 * Back returns to the list.
 */
export function StrengthFocusView({
  focus,
  names,
  lift,
  gender,
  nowMs,
  onAdvance,
  onStep,
  onAdjustRest,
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
  const muscles = useMemo<ExtendedBodyPart[]>(
    () =>
      (set?.muscles ?? []).map((m) => ({
        slug: m.slug as NonNullable<ExtendedBodyPart['slug']>,
        intensity: m.intensity,
      })),
    [set?.muscles]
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
        label: resting ? t('strength.focus.skipRest') : t('strength.focus.done'),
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
                <View style={styles.restRow}>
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
                </View>
                <Text style={[styles.label, { color: palette.textSecondary }]}>
                  {t('strength.focus.upNext')}
                </Text>
              </>
            ) : null}
            <View style={styles.inHand}>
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
                  {t('strength.focus.setOf', { n: set.setNumber, total: set.setCount })}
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
            </View>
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
                        { value: formatDecimalTrimmed(set.displayWeight, 1) }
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

      <View style={{ paddingBottom: bottomClearance }}>
        <Button {...action} style={styles.action} />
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
  restRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  restClock: { ...typography.heroNumber },
  inHand: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  inHandText: { flexShrink: 1, alignItems: 'center', gap: spacing.sm },
  exercise: { ...typography.screenTitle, textAlign: 'center' },
  set: { ...typography.headlineNumber, textAlign: 'center' },
  neighbour: { ...typography.bodySmall },
  stepper: { alignItems: 'center', gap: spacing.xs },
  action: { minHeight: layout.largeControl },
});
