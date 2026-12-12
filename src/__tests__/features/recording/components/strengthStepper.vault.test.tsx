/**
 * Scenario: the strength recorder's plus and minus pair re-implemented the shared stepper, so
 * its reading was not announced when it changed.
 *
 * Expected behaviour: the strength stepper is the shared stepper's control: one adjustable
 * reading in a polite live region, steps named by direction, and a typed reading when the
 * keypad opens from it.
 */

import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';

import { StrengthStepper } from '@/features/recording/components/StrengthStepper';

jest.mock('@/shared/app', () => ({
  useTheme: () => ({ isDark: false }),
}));

function renderStepper(onReadingPress?: () => void) {
  const onStep = jest.fn();
  const view = render(
    <StrengthStepper
      testID="kennel"
      label="Weight"
      incrementLabel="More"
      decrementLabel="Less"
      reading="40 kg"
      onStep={onStep}
      onReadingPress={onReadingPress}
    />
  );
  return { onStep, view };
}

describe('StrengthStepper', () => {
  it('announces its reading as one adjustable element in a polite live region', async () => {
    const { view } = renderStepper();
    const reading = (await view).getByTestId('kennel-value');

    expect(reading.props.accessibilityRole).toBe('adjustable');
    expect(reading.props.accessibilityLiveRegion).toBe('polite');
    expect(reading.props.accessibilityValue).toEqual({ text: '40 kg' });
  });

  it('names each step by its direction', async () => {
    const { onStep, view } = renderStepper();
    const tree = await view;

    await fireEvent.press(tree.getByTestId('kennel-plus'));
    await fireEvent.press(tree.getByTestId('kennel-minus'));
    expect(onStep.mock.calls).toEqual([[1], [-1]]);
  });

  it('opens the keypad from the reading, and from an activate action', async () => {
    const onReadingPress = jest.fn();
    const { view } = renderStepper(onReadingPress);
    const tree = await view;

    await fireEvent.press(tree.getByTestId('kennel-open-keypad'));
    const reading = tree.getByTestId('kennel-value');
    expect(reading.props.accessibilityActions.map((a: { name: string }) => a.name)).toContain(
      'activate'
    );
    reading.props.onAccessibilityAction({ nativeEvent: { actionName: 'activate' } });
    expect(onReadingPress).toHaveBeenCalledTimes(2);
  });

  it('is a read-only reading without a keypad handler', async () => {
    const { view } = renderStepper();
    const tree = await view;

    expect(tree.queryByTestId('kennel-open-keypad')).toBeNull();
  });
});
