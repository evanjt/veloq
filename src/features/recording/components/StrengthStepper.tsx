import { StepperControl } from '@/shared/ui/Stepper';

interface StrengthStepperProps {
  /** What the stepper changes, read by a screen reader with the reading. */
  label: string;
  incrementLabel: string;
  decrementLabel: string;
  /** The reading as the athlete reads it. */
  reading: string;
  /** One tap, up (1) or down (-1). The engine decides what a step is worth. */
  onStep: (direction: 1 | -1) => void;
  /**
   * A tap on the reading, or an activate from a screen reader, asks to type the value. Without
   * it the reading is read only.
   */
  onReadingPress?: (() => void) | undefined;
  /** Base id: the reading is `-value`, the buttons `-minus` and `-plus`. */
  testID: string;
}

/**
 * The shared stepper's control with no value and no step size of its own: a tap names a
 * direction and the engine answers with the new session.
 */
export function StrengthStepper({
  label,
  incrementLabel,
  decrementLabel,
  reading,
  onStep,
  onReadingPress,
  testID,
}: StrengthStepperProps) {
  return (
    <StepperControl
      compact
      accessibilityLabel={label}
      incrementLabel={incrementLabel}
      decrementLabel={decrementLabel}
      reading={reading}
      onStep={onStep}
      onReadingPress={onReadingPress}
      testID={testID}
    />
  );
}
