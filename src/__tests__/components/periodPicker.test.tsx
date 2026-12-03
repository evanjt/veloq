/**
 * Scenario: four period rows drew their choice by hand, each with its own
 * chips, so one window was a chip on one screen and a segment on another.
 *
 * Expected behaviour: one picker draws every period choice. Pressing a segment
 * reports its period once, and only the chosen segment reads as selected.
 */

import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react-native';

import { TIME_RANGES } from '@/shared/app/constants';
import { PeriodPicker } from '@/shared/ui/PeriodPicker';

jest.mock('react-i18next', () => require('../__shared__/i18nMock').keysOnly());
jest.mock('@/shared/app', () => ({ useTheme: () => ({ isDark: false }) }));

describe('PeriodPicker', () => {
  it('reports the period pressed and marks only the chosen one selected', async () => {
    const onChange = jest.fn();
    await render(
      <PeriodPicker testID="period" value="3m" options={TIME_RANGES} onChange={onChange} />
    );

    for (const range of TIME_RANGES) {
      expect(screen.getByTestId(`period-${range.id}`).props.accessibilityState).toEqual({
        selected: range.id === '3m',
      });
    }

    await fireEvent.press(screen.getByTestId('period-1y'));

    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenCalledWith('1y');
  });

  it('does not report the period already chosen', async () => {
    const onChange = jest.fn();
    await render(
      <PeriodPicker testID="period" value="3m" options={TIME_RANGES} onChange={onChange} />
    );

    await fireEvent.press(screen.getByTestId('period-3m'));

    expect(onChange).not.toHaveBeenCalled();
  });

  vaultIt('exposes every period as a tab named by its label, the chosen one selected', async () => {
    await render(
      <PeriodPicker testID="period" value="3m" options={TIME_RANGES} onChange={() => {}} />
    );

    for (const range of TIME_RANGES) {
      const tab = screen.getByRole('tab', { name: range.labelKey });
      expect(tab.props.accessibilityState).toMatchObject({ selected: range.id === '3m' });
    }
  });
});
