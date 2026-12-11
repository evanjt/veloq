// Mock split: wellness, react-i18next and the theme are mocked where the main file mocks the engine
/**
 * Scenario: the selected-day line on the calendar drew its text in a static
 * light colour, so in the dark theme it was a grey near 2.3:1 on the dark card.
 *
 * Expected behaviour: the line draws the secondary text colour of the active
 * theme, with or without a day selected.
 */

import React from 'react';
import { StyleSheet } from 'react-native';
import { render, screen } from '@testing-library/react-native';

import { CalendarDayReadout } from '@/features/fitness/components/CalendarDayReadout';
import { colors, darkColors } from '@/theme';

let mockIsDark = false;
jest.mock('@/shared/app', () => ({
  ...jest.requireActual('@/shared/app'),
  useTheme: () => ({ isDark: mockIsDark }),
}));

jest.mock('@/features/wellness', () => ({
  useWellnessDays: () =>
    new Map([
      [
        '2026-06-01',
        { date: '2026-06-01', fitnessText: '50', fatigueText: '60', formText: '-10', hrv: 62 },
      ],
    ]),
}));

jest.mock('react-i18next', () => require('../__shared__/i18nMock').keysOnly());

afterEach(() => {
  mockIsDark = false;
});

const THEMES = [
  { name: 'light', isDark: false, secondary: colors.textSecondary },
  { name: 'dark', isDark: true, secondary: darkColors.textSecondary },
] as const;

function lineColour(): string {
  return StyleSheet.flatten(screen.getByTestId('calendar-day-readout').props.style).color;
}

vaultDescribe('the calendar day readout', () => {
  vaultIt.each(THEMES)(
    'draws the secondary text colour of the $name theme with a day selected',
    ({ isDark, secondary }) => {
      mockIsDark = isDark;
      render(<CalendarDayReadout date="2026-06-01" firstDay="2026-05-01" lastDay="2026-06-10" />);

      expect(lineColour()).toBe(secondary);
    }
  );

  vaultIt.each(THEMES)(
    'draws the secondary text colour of the $name theme with no day selected',
    ({ isDark, secondary }) => {
      mockIsDark = isDark;
      render(<CalendarDayReadout date={null} firstDay="2026-05-01" lastDay="2026-06-10" />);

      expect(lineColour()).toBe(secondary);
    }
  );
});
