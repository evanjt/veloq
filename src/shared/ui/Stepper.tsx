/**
 * A minus and plus pair around a numeric reading, for a setting held between two bounds.
 *
 * The value is stored in one unit and shown in another, so a press moves to the next whole step
 * of the displayed unit and the result is written back in the stored unit, clamped to the bounds
 * there. The reading is one adjustable element for a screen reader, carrying the label, the
 * formatted reading and the increment and decrement actions, and each button is disabled at the
 * bound it would cross. The buttons stay separate elements beside the reading, so switch access
 * and VoiceOver's own navigation still reach each one.
 */

import React, { useCallback } from 'react';
import { StyleSheet, View, type AccessibilityActionEvent } from 'react-native';
import { Text } from 'react-native-paper';

import { useTheme } from '@/shared/app';
import { colors, darkColors, iconSize, layout, spacing, typography } from '@/theme';

import { Button } from './Button';
import { Icon } from './Icon';
import { IconButton } from './IconButton';
import { Stack } from './Stack';

export interface StepperScale {
  /** Displayed units per stored unit: 3.28084 for metres shown as feet. */
  perStored: number;
  /** One press, in displayed units. */
  step: number;
}

interface StepperBounds {
  /** Lower bound, in stored units. */
  min: number;
  /** Upper bound, in stored units. */
  max: number;
  scale: StepperScale;
}

/** A displayed value within this many steps of a grid line is on it, so a lossy round trip still moves. */
const GRID_TOLERANCE = 1e-6;

/**
 * The stored value one press away: the next whole step of the displayed unit in the direction
 * pressed, converted back and clamped to the bounds in the stored unit.
 */
export function stepValue(value: number, direction: 1 | -1, bounds: StepperBounds): number {
  const { min, max, scale } = bounds;
  const position = (value * scale.perStored) / scale.step;
  const index =
    direction > 0
      ? Math.floor(position + GRID_TOLERANCE) + 1
      : Math.ceil(position - GRID_TOLERANCE) - 1;
  const next = (index * scale.step) / scale.perStored;
  return Math.max(min, Math.min(max, next));
}

export interface StepperProps extends StepperBounds {
  /** The setting's name, which the adjustable element announces. */
  accessibilityLabel: string;
  decrementLabel: string;
  incrementLabel: string;
  /** The current value, in stored units. */
  value: number;
  /** The reading, in the athlete's unit, from a stored value. */
  format: (value: number) => string;
  onChange: (value: number) => void;
  /** Smaller buttons and a tighter reading, for a stepper inside a dense row. */
  compact?: boolean | undefined;
  /** Base id: the adjustable reading is `-value`, the buttons `-minus` and `-plus`. */
  testID?: string;
}

const STEP_ACTIONS = [{ name: 'increment' }, { name: 'decrement' }];
const TYPED_STEP_ACTIONS = [...STEP_ACTIONS, { name: 'activate' }];

export interface StepperControlProps {
  /** The setting's name, which the adjustable element announces. */
  accessibilityLabel: string;
  decrementLabel: string;
  incrementLabel: string;
  /** The reading, in the athlete's unit. */
  reading: string;
  /** One press, up (1) or down (-1). */
  onStep: (direction: 1 | -1) => void;
  /**
   * A press on the reading, or an activate from a screen reader, asks to type the value. Without
   * it the reading is read only.
   */
  onReadingPress?: (() => void) | undefined;
  /** The decrement button is disabled at its lower bound. */
  atMin?: boolean | undefined;
  /** The increment button is disabled at its upper bound. */
  atMax?: boolean | undefined;
  /** Smaller buttons and a tighter reading, for a stepper inside a dense row. */
  compact?: boolean | undefined;
  /** 56 dp buttons and a headline reading, for a stepper read and pressed at arm's length. */
  large?: boolean | undefined;
  /** Base id: the reading is `-value`, the buttons `-minus` and `-plus`, the keypad `-open-keypad`. */
  testID?: string | undefined;
}

/**
 * The stepper's control: a minus and plus pair around one adjustable reading. It owns no value
 * and no step size, so `Stepper` drives it from a bounded number and a caller whose engine
 * decides what a step is worth drives it from a direction alone.
 */
export function StepperControl({
  accessibilityLabel,
  decrementLabel,
  incrementLabel,
  reading,
  onStep,
  onReadingPress,
  atMin,
  atMax,
  compact,
  large,
  testID,
}: StepperControlProps) {
  const { isDark } = useTheme();
  const textPrimary = isDark ? darkColors.textPrimary : colors.textPrimary;
  const textSecondary = isDark ? darkColors.textSecondary : colors.textSecondary;
  const id = (part: string) => (testID ? { testID: `${testID}-${part}` } : {});

  const onAccessibilityAction = useCallback(
    (event: AccessibilityActionEvent) => {
      if (event.nativeEvent.actionName === 'increment') onStep(1);
      else if (event.nativeEvent.actionName === 'decrement') onStep(-1);
      else if (event.nativeEvent.actionName === 'activate') onReadingPress?.();
    },
    [onStep, onReadingPress]
  );

  const round = large ? { round: layout.largeControl } : {};
  const glyph = large ? iconSize.md : iconSize.sm;

  return (
    <Stack row gap={compact ? 'xs' : 'sm'}>
      <IconButton
        {...id('minus')}
        onPress={() => onStep(-1)}
        accessibilityLabel={decrementLabel}
        variant="secondary"
        compact={!!compact}
        {...round}
        disabled={!!atMin}
      >
        <Icon name="minus" size={glyph} color={textSecondary} />
      </IconButton>
      <View
        {...id('value')}
        accessible
        accessibilityRole="adjustable"
        accessibilityLabel={accessibilityLabel}
        accessibilityValue={{ text: reading }}
        accessibilityActions={onReadingPress ? TYPED_STEP_ACTIONS : STEP_ACTIONS}
        onAccessibilityAction={onAccessibilityAction}
        accessibilityLiveRegion="polite"
        style={compact ? styles.compactValue : undefined}
      >
        {onReadingPress ? (
          <Button
            {...id('open-keypad')}
            variant="ghost"
            size="sm"
            label={reading}
            onPress={onReadingPress}
          />
        ) : (
          <Text
            style={[
              compact ? styles.compactText : large ? styles.largeText : styles.value,
              { color: textPrimary },
            ]}
          >
            {reading}
          </Text>
        )}
      </View>
      <IconButton
        {...id('plus')}
        onPress={() => onStep(1)}
        accessibilityLabel={incrementLabel}
        variant="secondary"
        compact={!!compact}
        {...round}
        disabled={!!atMax}
      >
        <Icon name="plus" size={glyph} color={textSecondary} />
      </IconButton>
    </Stack>
  );
}

export function Stepper({
  accessibilityLabel,
  decrementLabel,
  incrementLabel,
  value,
  min,
  max,
  scale,
  format,
  onChange,
  compact,
  testID,
}: StepperProps) {
  const step = useCallback(
    (direction: 1 | -1) => {
      const next = stepValue(value, direction, { min, max, scale });
      if (next !== value) onChange(next);
    },
    [value, min, max, scale, onChange]
  );

  return (
    <StepperControl
      accessibilityLabel={accessibilityLabel}
      decrementLabel={decrementLabel}
      incrementLabel={incrementLabel}
      reading={format(value)}
      onStep={step}
      atMin={value <= min}
      atMax={value >= max}
      compact={compact}
      testID={testID}
    />
  );
}

const styles = StyleSheet.create({
  value: {
    ...typography.bodyBold,
    fontVariant: ['tabular-nums'],
    minWidth: 60,
    textAlign: 'center',
  },
  largeText: {
    ...typography.headlineNumber,
    fontVariant: ['tabular-nums'],
    minWidth: spacing.xxl * 3,
    textAlign: 'center',
  },
  compactValue: { minWidth: spacing.xxl, alignItems: 'center' },
  compactText: { ...typography.bodyCompactBold },
});
