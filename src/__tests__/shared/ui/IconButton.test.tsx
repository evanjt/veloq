/**
 * Scenario: icon-only actions were hand-rolled with a glyph-sized press target and no name.
 *
 * Expected behaviour: `IconButton` reaches the platform tap-target minimum, its drawn square
 * plus hit slop, whatever the glyph size, carries its label to the accessibility tree, and refuses a press
 * while disabled. A toggle that is on fills the control on blue under a white glyph and says so to a
 * screen reader, and an idle glyph takes the secondary icon ink without the caller choosing it. With
 * `round` it draws a full circle of the given diameter on the given ground under a white glyph.
 */

import { Text } from 'react-native';
import { fireEvent, render } from '@testing-library/react-native';

import { IconButton } from '@/shared/ui/IconButton';

jest.mock('@/shared/app', () => ({
  useTheme: () => ({ isDark: false }),
}));

describe('IconButton', () => {
  it('presses, and refuses a press while disabled', async () => {
    const onPress = jest.fn();
    const { getByTestId, rerender } = await render(
      <IconButton accessibilityLabel="Back" onPress={onPress} testID="i">
        <Text>x</Text>
      </IconButton>
    );
    await fireEvent.press(getByTestId('i'));
    expect(onPress).toHaveBeenCalledTimes(1);

    await rerender(
      <IconButton accessibilityLabel="Back" onPress={onPress} disabled testID="i">
        <Text>x</Text>
      </IconButton>
    );
    await fireEvent.press(getByTestId('i'));
    expect(onPress).toHaveBeenCalledTimes(1);
  });
});
