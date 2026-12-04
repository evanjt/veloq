/**
 * Scenario: the Display spoke shows appearance, units and the primary sport as toggles in one
 * card, and the language as one row that opens its own sheet.
 * Expected behaviour: one section card holds the theme, unit and sport pickers in that order,
 * then the language row. The language list is not drawn inline, and pressing the row opens the
 * language sheet route.
 */

import React from 'react';
import { View } from 'react-native';
import { fireEvent, render, within } from '@testing-library/react-native';

import { DisplaySettings } from '@/features/settings/components/DisplaySettings';
import { settingsStyles } from '@/features/settings/components/settingsStyles';
import { navigateTo } from '@/shared/app/navigation';
import { languageLabel } from '@/shared/app/LanguageStore';

jest.mock('veloqrs', () => require('../../__shared__/veloqrsStub'));
jest.mock('react-i18next', () => require('../../__shared__/i18nMock').keysOnly());
jest.mock('@/shared/app', () => ({
  ...jest.requireActual('@/shared/app'),
  useTheme: () => ({ isDark: false }),
}));
jest.mock('@/shared/app/navigation', () => ({ navigateTo: jest.fn() }));

function renderDisplay(language = 'en-GB') {
  return render(
    <DisplaySettings
      themePreference="system"
      onThemeChange={jest.fn()}
      unitPreference="metric"
      onUnitChange={jest.fn()}
      intervalsUnitPreference={null}
      primarySport="Running"
      onSportChange={jest.fn()}
      language={language}
    />
  );
}

describe('DisplaySettings', () => {
  it('puts the theme picker, sport picker and language row in one card', async () => {
    const screen = await renderDisplay();
    const cards = screen.UNSAFE_getAllByType(View).filter((v) => {
      const style = ([] as unknown[]).concat(v.props.style);
      return style.includes(settingsStyles.sectionCard);
    });
    expect(cards).toHaveLength(1);
    const card = within(cards[0]);
    expect(card.getByTestId('theme-button-system')).toBeTruthy();
    expect(card.getByText('filters.cycling')).toBeTruthy();
    expect(card.getByTestId('settings-language-row')).toBeTruthy();
  });

  it('shows the theme, unit and primary-sport toggles and no language control inline', async () => {
    const screen = await renderDisplay();
    expect(screen.getByTestId('settings-theme-toggle')).toBeTruthy();
    expect(screen.getByTestId('settings-unit-toggle')).toBeTruthy();
    expect(screen.queryByTestId('language-system')).toBeNull();
    expect(screen.queryAllByTestId(/^language-/)).toHaveLength(0);
  });

  it('orders Appearance, Units, Primary sport, then Language', async () => {
    const screen = await renderDisplay();
    const order = screen
      .getAllByText(/^settings\.(appearance|units|primarySport|language)$/)
      .map((node) => node.props.children);
    expect(order).toEqual([
      'settings.appearance',
      'settings.units',
      'settings.primarySport',
      'settings.language',
    ]);
  });

  it('names the current language on the language row', async () => {
    const screen = await renderDisplay('de-CH');
    const row = screen.getByTestId('settings-language-row');
    expect(within(row).getByText(languageLabel('de-CH').label)).toBeTruthy();
  });

  it('opens the language sheet route when the language row is pressed', async () => {
    const screen = await renderDisplay();
    fireEvent.press(screen.getByTestId('settings-language-row'));
    expect(navigateTo).toHaveBeenCalledWith('/sheets/language');
  });
});
