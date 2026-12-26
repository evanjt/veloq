/**
 * Scenario: a choice of one from a short list is a small secondary button that
 * reads the current value and opens the list on the anchored popup.
 *
 * Expected behaviour: the button is spoken as its name and the value, a press
 * opens a list with exactly the current option checked and every row at the
 * tap target, and a choice calls `onChange` once, fires the selection haptic
 * and closes the list. Choosing the current option again closes the list and
 * changes nothing. A press the moment the button appears still opens it.
 */

import { useState } from 'react';
import { Platform } from 'react-native';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import * as Haptics from 'expo-haptics';
import { PaperProvider } from 'react-native-paper';

import { SelectButton } from '@/shared/ui';

jest.mock('@/shared/app', () => ({ useTheme: () => ({ isDark: false }) }));

jest.mock('expo-haptics', () => ({
  ...jest.requireActual('expo-haptics'),
  performAndroidHapticsAsync: jest.fn(() => Promise.resolve()),
}));

type Tide = 'neap' | 'spring' | 'king' | 'slack';

const TIDES: readonly { value: Tide; label: string }[] = [
  { value: 'neap', label: 'Neap' },
  { value: 'spring', label: 'Spring' },
  { value: 'king', label: 'King' },
  { value: 'slack', label: 'Slack' },
];

function Harness({
  onChange,
  size = 'sm',
}: {
  onChange: (value: Tide) => void;
  size?: 'sm' | 'compact';
}) {
  const [tide, setTide] = useState<Tide>('spring');
  return (
    <PaperProvider>
      <SelectButton
        testID="tide-select"
        accessibilityLabel="Tide"
        size={size}
        value={tide}
        options={TIDES}
        onChange={(next) => {
          onChange(next);
          setTide(next);
        }}
      />
    </PaperProvider>
  );
}

/** Presses the button and waits for the rows. */
async function openList() {
  await act(async () => {
    await fireEvent.press(screen.getByTestId('tide-select'));
  });
  await flushAnimations();
  expect(screen.getAllByRole('menuitem').length).toBeGreaterThan(0);
}

/** Runs every pending timer inside act, so the menu's open and close finish without polling the wall clock. */
async function flushAnimations() {
  await act(async () => {
    jest.runAllTimers();
  });
}

beforeEach(() => {
  jest.useFakeTimers();
  jest.replaceProperty(Platform, 'OS', 'android');
  jest.clearAllMocks();
});
afterEach(() => {
  jest.useRealTimers();
  jest.restoreAllMocks();
});

describe('SelectButton', () => {
  it('calls onChange once with the choice, fires the selection haptic and closes', async () => {
    const onChange = jest.fn();
    await render(<Harness onChange={onChange} />);

    await openList();
    await act(async () => {
      await fireEvent.press(screen.getByLabelText('King'));
    });

    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith('king');
    expect(Haptics.performAndroidHapticsAsync).toHaveBeenCalledTimes(1);
    expect(Haptics.performAndroidHapticsAsync).toHaveBeenCalledWith(
      Haptics.AndroidHaptics.Segment_Tick
    );
    await flushAnimations();
    expect(screen.queryAllByRole('menuitem')).toHaveLength(0);
    expect(screen.getByTestId('tide-select')).toHaveTextContent('King');
  });
});
