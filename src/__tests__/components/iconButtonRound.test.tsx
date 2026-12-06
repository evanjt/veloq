/**
 * Scenario: a floating or bar control is a round disc of its own size and ground.
 *
 * Expected behaviour: `IconButton` with `round` draws a full circle of the given diameter, fills
 * the given ground under a white glyph, and still presses and refuses a press while disabled.
 */

import React from 'react';
import { Text } from 'react-native';
import { fireEvent, render } from '@testing-library/react-native';

import { IconButton } from '@/shared/ui/IconButton';
import { colors, layout } from '@/theme';

jest.mock('@/shared/app', () => ({
  useTheme: () => ({ isDark: false }),
}));

function flatten(style: unknown): Record<string, number | string> {
  return Object.assign({}, ...[style].flat(Infinity).filter(Boolean)) as Record<
    string,
    number | string
  >;
}

describe('IconButton round form', () => {
  it('is a circle of the given diameter on the given ground', async () => {
    const { getByTestId } = await render(
      <IconButton accessibilityLabel="Start" round={60} ground="#c00000" testID="i">
        <Text>x</Text>
      </IconButton>
    );
    const style = flatten(getByTestId('i').props.style);
    expect(style.width).toBe(60);
    expect(style.height).toBe(60);
    expect(style.borderRadius).toBe(layout.borderRadiusFull);
    expect(style.backgroundColor).toBe('#c00000');
    expect(style.borderWidth).toBe(0);
  });

  it('presses, and refuses a press while disabled', async () => {
    const onPress = jest.fn();
    const { getByTestId, rerender } = await render(
      <IconButton
        accessibilityLabel="Start"
        round={60}
        ground="#c00000"
        onPress={onPress}
        testID="i"
      >
        <Text>x</Text>
      </IconButton>
    );
    await fireEvent.press(getByTestId('i'));
    expect(onPress).toHaveBeenCalledTimes(1);
    await rerender(
      <IconButton
        accessibilityLabel="Start"
        round={60}
        ground="#c00000"
        onPress={onPress}
        disabled
        testID="i"
      >
        <Text>x</Text>
      </IconButton>
    );
    await fireEvent.press(getByTestId('i'));
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it('reads a white glyph ink on a given ground', async () => {
    let ink = '';
    function Probe() {
      ink = require('@/shared/ui/IconButton').useIconButtonInk();
      return null;
    }
    await render(
      <IconButton accessibilityLabel="Start" round={60} ground="#c00000">
        <Probe />
      </IconButton>
    );
    expect(ink).toBe(colors.textOnFill);
  });
});
