/**
 * Scenario: a settings switch drawn beside a label in a plain view is two focus
 * stops, the switch read as "switch, off" with no name, and a tap on the label
 * does nothing.
 *
 * Expected behaviour: the row is one element with the switch role, named by its
 * title and described by its description, that toggles from a tap anywhere on it
 * with one selection haptic. The switch inside it is hidden from assistive
 * technology so it is not a second stop, and still toggles from its own thumb.
 * It sits in a container that takes it out of keyboard focus too, since
 * Android's native switch is focusable and takes no prop that turns it off, so a
 * keyboard user meets one stop per row and not a second that draws nothing.
 */

import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react-native';
import * as Haptics from 'expo-haptics';
import { Switch as PaperSwitch } from 'react-native-paper';

import { SwitchRow } from '@/shared/ui';

jest.mock('expo-haptics', () => ({
  ...jest.requireActual('expo-haptics'),
  selectionAsync: jest.fn(() => Promise.resolve()),
}));

jest.mock('@/shared/app', () => ({ useTheme: () => ({ isDark: false }) }));

beforeEach(() => {
  jest.clearAllMocks();
});

async function renderRow(props: Partial<React.ComponentProps<typeof SwitchRow>> = {}) {
  const onValueChange = jest.fn();
  await render(
    <SwitchRow
      title="Night lights"
      description="Turns the porch lamp on at dusk."
      value={false}
      onValueChange={onValueChange}
      testID="night-lights"
      {...props}
    />
  );
  return onValueChange;
}

describe('SwitchRow', () => {
  it('flips from a tap on the title, with one selection haptic', async () => {
    const onValueChange = await renderRow({ value: true });

    await fireEvent.press(screen.getByText('Night lights'));

    expect(onValueChange).toHaveBeenCalledTimes(1);
    expect(onValueChange).toHaveBeenCalledWith(false);
    expect(Haptics.selectionAsync).toHaveBeenCalledTimes(1);
  });

  it('flips from its own thumb with one selection haptic', async () => {
    const onValueChange = await renderRow();
    const thumb = screen.UNSAFE_getByType(PaperSwitch);

    thumb.props.onValueChange(true);

    expect(onValueChange).toHaveBeenCalledTimes(1);
    expect(onValueChange).toHaveBeenCalledWith(true);
    expect(Haptics.selectionAsync).toHaveBeenCalledTimes(1);
  });

  it('does nothing while disabled, and says so', async () => {
    const onValueChange = await renderRow({ disabled: true });

    const row = screen.getByRole('switch', { name: 'Night lights' });
    expect(row).toBeDisabled();
    await fireEvent.press(row);

    expect(onValueChange).not.toHaveBeenCalled();
    expect(Haptics.selectionAsync).not.toHaveBeenCalled();
  });
});
