import { StyleSheet, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import {
  FfiFocusPhase,
  FfiWeightUnit,
  type FfiFocusState,
  type FfiLiveStrengthSession,
} from 'veloqrs';

import { useTheme } from '@/shared/app';
import { ABSENT } from '@/shared/format/absent';
import { formatDecimal, formatDecimalTrimmed } from '@/shared/format/number';
import { Button } from '@/shared/ui/Button';
import { DENSE_TEXT_SCALE } from '@/shared/ui/DenseText';
import { FitText } from '@/shared/ui/FitText';
import { IconButton } from '@/shared/ui/IconButton';
import { PressTarget } from '@/shared/ui/PressTarget';
import { Stack } from '@/shared/ui/Stack';
import { useBottomClearance } from '@/shared/ui/tabBarClearance';
import { colors, darkColors, layout, spacing, stroke, typography } from '@/theme';

import { useClock } from '../hooks/useTimer';
import { holdClock } from '../lib/strengthSetColumns';

/** The bar's slot, in dp. It is the same in every phase, so nothing above it moves. */
export const STRENGTH_NOW_BAR_HEIGHT = 80;

/** The length of one press of the rest pair, in seconds. The engine moves the rest by this step. */
const REST_STEP_SECS = 15;

/**
 * The pair that lengthens (1) or shortens (-1) a running timed rest. The engine owns the step, so
 * a press sends only its direction. Drawn in the bar and beside the focus view's countdown.
 */
export function RestAdjust({
  testID,
  onAdjust,
}: {
  testID: string;
  onAdjust: (direction: 1 | -1) => void;
}) {
  const { t } = useTranslation();
  const what = t('strength.focus.rest');
  return (
    <Stack row gap="sm">
      <Button
        testID={`${testID}-shorter`}
        dense
        variant="secondary"
        style={styles.restControl}
        label={t('units.secondsValue', { value: `−${REST_STEP_SECS}` })}
        accessibilityLabel={t('strength.recorder.decrease', { what })}
        onPress={() => onAdjust(-1)}
      />
      <Button
        testID={`${testID}-longer`}
        dense
        variant="secondary"
        style={styles.restControl}
        label={t('units.secondsValue', { value: `+${REST_STEP_SECS}` })}
        accessibilityLabel={t('strength.recorder.increase', { what })}
        onPress={() => onAdjust(1)}
      />
    </Stack>
  );
}

interface StrengthNowBarProps {
  session: FfiLiveStrengthSession;
  /** The engine's focus read; its phase says which of the four states the bar shows. */
  focus: FfiFocusState | null;
  /** End the set in hand: ask the count done, then complete it. */
  onEndSet: (exercise: number, set: number) => void;
  /** Open the set editor on the set in hand. */
  onEdit: (exercise: number, set: number, field: 'reps' | 'time') => void;
  onOpenFocus: () => void;
  /** Start the next set: end the rest. */
  onStartSet: () => void;
  /** Lengthen (1) or shorten (-1) the running timed rest. */
  onAdjustRest: (direction: 1 | -1) => void;
  onFinish: () => void;
  onAddExercise: () => void;
  /** An overlay covers the bar: hide it from screen readers while it is up. */
  covered: boolean;
}

/**
 * What to do now, fixed above the bottom inset: the set in hand with End set, the
 * rest with Start set, all sets done with Finish, or no sets with Add exercise.
 * The caption takes the bar's full width, over a row of the figure and its controls.
 */
export function StrengthNowBar(props: StrengthNowBarProps) {
  const { isDark } = useTheme();
  const palette = isDark ? darkColors : colors;
  const bottomClearance = useBottomClearance();
  return (
    <View
      testID="strength-now"
      style={{ paddingBottom: bottomClearance }}
      accessibilityElementsHidden={props.covered}
      importantForAccessibility={props.covered ? 'no-hide-descendants' : 'auto'}
    >
      <View testID="strength-now-bar" style={[styles.bar, { borderTopColor: palette.border }]}>
        <Phase {...props} />
      </View>
    </View>
  );
}

function Phase({
  session,
  focus,
  onEndSet,
  onEdit,
  onOpenFocus,
  onStartSet,
  onAdjustRest,
  onFinish,
  onAddExercise,
}: StrengthNowBarProps) {
  const { t } = useTranslation();
  if (!focus) return null;

  const unitKey =
    session.weightUnit === FfiWeightUnit.Pound
      ? 'strength.recorder.weightLb'
      : 'strength.recorder.weightKg';

  if (focus.phase === FfiFocusPhase.Empty) {
    return (
      <>
        {/* The sentence takes the full width: beside the button it would not fit on one line. */}
        <Caption text={t('strength.nowBar.emptyHint')} />
        <Row>
          <Figure text={t('strength.recorder.noSets')} small />
          <Button
            testID="strength-now-add"
            dense
            label={t('strength.recorder.addExercise')}
            onPress={onAddExercise}
          />
        </Row>
      </>
    );
  }

  if (focus.phase === FfiFocusPhase.Finished) {
    const sets = t('strength.nowBar.sets', { count: session.setsDone });
    return (
      <>
        <Caption text={t('strength.nowBar.allDone')} />
        <Row>
          <Figure
            text={
              session.volume > 0
                ? t('strength.nowBar.totals', {
                    sets,
                    volume: t(unitKey, { value: formatDecimal(session.volume, 0) }),
                  })
                : sets
            }
          />
          <Button
            testID="strength-now-finish"
            dense
            label={t('strength.recorder.finish')}
            onPress={onFinish}
          />
        </Row>
      </>
    );
  }

  const exerciseIndex = session.currentExercise;
  const setIndex = session.currentSet;
  const current = focus.current;
  if (exerciseIndex == null || setIndex == null || !current) return null;
  const exercise = session.exercises[exerciseIndex];
  if (!exercise) return null;

  if (focus.phase === FfiFocusPhase.Rest && focus.restStartedAt != null) {
    return (
      <>
        {focus.restEndsAt != null && focus.restSecs ? (
          <DrainLine endsAt={focus.restEndsAt} secs={focus.restSecs} />
        ) : null}
        <Caption
          text={
            current.warmUp
              ? t('strength.nowBar.restNextWarmUp', { exercise: exercise.displayName })
              : t('strength.nowBar.restNext', {
                  exercise: exercise.displayName,
                  n: current.setNumber,
                })
          }
        />
        <Row>
          <RestFigure startedAt={focus.restStartedAt} endsAt={focus.restEndsAt} />
          <Stack row gap="sm">
            {/* A rest that is off has no end to move, so it takes no pair. */}
            {focus.restEndsAt != null ? (
              <RestAdjust testID="strength-now-rest" onAdjust={onAdjustRest} />
            ) : null}
            {focus.restEndsAt != null ? (
              // An icon, since a worded button beside the pair leaves the countdown no room.
              <IconButton
                testID="strength-rest-start"
                accessibilityLabel={t('strength.nowBar.startSet')}
                onPress={onStartSet}
              >
                <IconButton.Glyph name="play" />
              </IconButton>
            ) : (
              <Button
                testID="strength-rest-start"
                dense
                icon="play"
                label={t('strength.nowBar.startSet')}
                onPress={onStartSet}
              />
            )}
          </Stack>
        </Row>
      </>
    );
  }

  const members = session.exercises.filter((e) => e.groupNo === exercise.groupNo).length;
  // A warm-up has no working number, so it is named as one.
  const setOf = current.warmUp
    ? t('strength.nowBar.grouped', {
        group: exercise.displayName,
        set: t('strength.recorder.warmUp'),
      })
    : t('strength.nowBar.setOf', {
        exercise: exercise.displayName,
        n: current.setNumber,
        total: current.setCount,
      });
  const caption =
    exercise.groupNo == null
      ? setOf
      : t('strength.nowBar.grouped', {
          group: t(members >= 3 ? 'strength.recorder.circuit' : 'strength.recorder.superset'),
          set: setOf,
        });

  const timed = current.durationSecs != null && current.reps == null;
  const weight =
    exercise.weighted && current.displayWeight != null
      ? t(unitKey, {
          value: formatDecimalTrimmed(
            current.displayWeight,
            session.weightUnit === FfiWeightUnit.Pound ? 1 : 2
          ),
        })
      : null;
  const value = timed
    ? holdClock(current.durationSecs ?? 0)
    : current.reps != null
      ? String(current.reps)
      : null;
  const figure =
    weight != null && value != null
      ? t('strength.nowBar.weightByReps', { weight, reps: value })
      : value != null
        ? timed
          ? value
          : t('strength.repsCount', { count: current.reps })
        : (weight ?? ABSENT);

  const field = exercise.timed ? 'time' : 'reps';
  const edit = () => onEdit(exerciseIndex, setIndex, field);

  return (
    <>
      <Caption text={caption} />
      <Row>
        <IconButton
          testID="strength-now-focus"
          accessibilityLabel={t('strength.focus.open')}
          onPress={onOpenFocus}
        >
          <IconButton.Glyph name="arrow-expand" />
        </IconButton>
        {/* press-area: the figure of the set in hand, which opens its editor */}
        <PressTarget
          testID="strength-now-text"
          accessibilityRole="button"
          accessibilityLabel={`${caption}, ${figure}`}
          onPress={edit}
          style={styles.textHit}
        >
          <Figure text={figure} />
        </PressTarget>
        <Button
          testID="strength-now-done"
          dense
          icon="check"
          label={t('strength.nowBar.endSet')}
          onPress={() => onEndSet(exerciseIndex, setIndex)}
        />
      </Row>
    </>
  );
}

/** What the figure under it is, on one line across the whole bar. */
function Caption({ text }: { text: string }) {
  const { isDark } = useTheme();
  const palette = isDark ? darkColors : colors;
  return (
    <FitText
      testID="strength-now-caption"
      maxFontSizeMultiplier={DENSE_TEXT_SCALE}
      style={[styles.caption, { color: palette.textSecondary }]}
    >
      {text}
    </FitText>
  );
}

/** The figure and its controls, under the caption. */
function Row({ children }: { children: React.ReactNode }) {
  return (
    <Stack row gap="sm" testID="strength-now-row">
      {children}
    </Stack>
  );
}

function Figure({
  text,
  small = false,
  rigid = false,
  testID = 'strength-now-figure',
  color,
}: {
  text: string;
  /** The figure is words rather than a number. */
  small?: boolean;
  /** The column keeps the figure's own width, whatever stands beside it. */
  rigid?: boolean;
  testID?: string;
  color?: string;
}) {
  const { isDark } = useTheme();
  const palette = isDark ? darkColors : colors;
  const ink = { color: color ?? palette.textPrimary };
  return (
    <View testID="strength-now-figure-column" style={rigid ? styles.rigidColumn : styles.column}>
      <FitText
        testID={testID}
        maxFontSizeMultiplier={DENSE_TEXT_SCALE}
        style={[small ? styles.hint : styles.figure, ink]}
      >
        {text}
      </FitText>
    </View>
  );
}

/**
 * The rest, counting down to its end and then up past it, or up from its start
 * when it has no end. It reads the one-second clock itself, so only it re-renders.
 */
function RestFigure({ startedAt, endsAt }: { startedAt: number; endsAt: number | undefined }) {
  const { isDark } = useTheme();
  const palette = isDark ? darkColors : colors;
  const now = useClock() / 1000;
  const remaining = endsAt == null ? null : Math.ceil(endsAt - now);
  const over = remaining != null && remaining < 0;
  const figure =
    endsAt == null
      ? holdClock(Math.max(0, Math.floor(now - startedAt)))
      : over
        ? `+${holdClock(Math.floor(now - endsAt))}`
        : holdClock(remaining ?? 0);
  return (
    <Figure
      text={figure}
      testID="strength-rest-elapsed"
      rigid
      {...(over ? { color: palette.warningText } : {})}
    />
  );
}

/** The share of the rest still to run, as a line along the bar's top edge. */
function DrainLine({ endsAt, secs }: { endsAt: number; secs: number }) {
  const { isDark } = useTheme();
  const palette = isDark ? darkColors : colors;
  const now = useClock() / 1000;
  const share = Math.min(1, Math.max(0, (endsAt - now) / secs));
  return (
    <View
      testID="strength-now-drain"
      style={[styles.drain, { width: `${share * 100}%`, backgroundColor: palette.actionPrimary }]}
    />
  );
}

const styles = StyleSheet.create({
  bar: {
    height: STRENGTH_NOW_BAR_HEIGHT,
    justifyContent: 'center',
    paddingHorizontal: spacing.md,
    borderTopWidth: stroke.hairline,
  },
  restControl: { minWidth: layout.minTapTarget, minHeight: layout.minTapTarget },
  textHit: {
    flex: 1,
    alignSelf: 'stretch',
    justifyContent: 'center',
    minHeight: layout.minTapTarget,
  },
  column: { flex: 1, justifyContent: 'center' },
  rigidColumn: { flexGrow: 1, flexShrink: 0 },
  caption: { ...typography.caption },
  figure: { ...typography.statsValueLarge, fontVariant: ['tabular-nums'] },
  hint: { ...typography.body },
  drain: { position: 'absolute', top: 0, left: 0, height: stroke.two },
});
