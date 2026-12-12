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

import React, { useState } from 'react';
import { Platform, StyleSheet } from 'react-native';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react-native';
import * as Haptics from 'expo-haptics';
import { PaperProvider } from 'react-native-paper';

import { SelectButton, selectLabel } from '@/shared/ui';
import { MIN_TAP_TARGET, controlHeight, layout } from '@/theme';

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

const flat = (node: { props: { style?: unknown } }) =>
  StyleSheet.flatten(node.props.style as never) as Record<string, unknown>;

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
  await screen.findAllByRole('menuitem');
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

describe('selectLabel', () => {
  vaultIt('names the control and its current value', () => {
    expect(selectLabel('Time range', '1 year')).toBe('Time range: 1 year');
  });
});

describe('SelectButton', () => {
  vaultIt('reads the current value and is spoken as the name and the value', async () => {
    await render(<Harness onChange={jest.fn()} />);

    const button = screen.getByTestId('tide-select');
    expect(button).toHaveTextContent('Spring');
    expect(button.props.accessibilityLabel).toBe('Tide: Spring');
    expect(button.props.accessibilityState).toMatchObject({ expanded: false });
    expect(screen.queryAllByRole('menuitem')).toHaveLength(0);
  });

  vaultIt(
    'opens a list with the current option checked and every row at the tap target',
    async () => {
      await render(<Harness onChange={jest.fn()} />);

      await openList();

      {
        const rows = screen.getAllByRole('menuitem');
        expect(rows).toHaveLength(TIDES.length);
        const checked = rows.filter((row) => row.props.accessibilityState?.checked);
        expect(checked).toHaveLength(1);
        expect(checked[0].props.accessibilityLabel).toBe('Spring');
        for (const row of rows) {
          expect(flat(row).minHeight).toBeGreaterThanOrEqual(MIN_TAP_TARGET.android);
        }
      }
      expect(screen.getByTestId('tide-select').props.accessibilityState).toMatchObject({
        expanded: true,
      });
    }
  );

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
    await waitFor(() => expect(screen.queryAllByRole('menuitem')).toHaveLength(0));
    expect(screen.getByTestId('tide-select')).toHaveTextContent('King');
  });

  vaultIt('closes on the current option and changes nothing', async () => {
    const onChange = jest.fn();
    await render(<Harness onChange={onChange} />);

    await openList();
    await act(async () => {
      await fireEvent.press(screen.getByLabelText('Spring'));
    });

    expect(onChange).not.toHaveBeenCalled();
    expect(Haptics.performAndroidHapticsAsync).not.toHaveBeenCalled();
    await waitFor(() => expect(screen.queryAllByRole('menuitem')).toHaveLength(0));
  });

  vaultIt('opens on a press straight after it appears', async () => {
    await render(<Harness onChange={jest.fn()} />);

    await act(async () => {
      await fireEvent.press(screen.getByTestId('tide-select'));
    });
    await act(async () => {
      jest.advanceTimersByTime(1000);
    });

    expect(screen.getAllByRole('menuitem')).toHaveLength(TIDES.length);
  });

  vaultIt('draws the default select at the small button height', async () => {
    await render(<Harness onChange={jest.fn()} />);

    expect(flat(screen.getByTestId('tide-select')).minHeight).toBe(controlHeight.buttonSm);
  });

  vaultIt('draws a compact select at the chip height and reaches the tap target', async () => {
    await render(<Harness onChange={jest.fn()} size="compact" />);

    const button = screen.getByTestId('tide-select');
    const slop = button.props.hitSlop as { top: number; bottom: number };
    const drawn = flat(button).minHeight as number;
    expect(drawn).toBe(controlHeight.chip);
    expect(drawn + slop.top + slop.bottom).toBeGreaterThanOrEqual(layout.minTapTarget);

    await openList();
    expect(screen.getAllByRole('menuitem')).toHaveLength(TIDES.length);
  });

  vaultIt('reads the unmatched label when the value is none of the options', async () => {
    await render(
      <PaperProvider>
        <SelectButton
          testID="tide-select"
          accessibilityLabel="Tide"
          value={null}
          unmatchedLabel="Mixed"
          options={TIDES}
          onChange={jest.fn()}
        />
      </PaperProvider>
    );

    expect(screen.getByTestId('tide-select')).toHaveTextContent('Mixed');
    await openList();
    const checked = screen
      .getAllByRole('menuitem')
      .filter((row) => row.props.accessibilityState?.checked);
    expect(checked).toHaveLength(0);
  });
});
