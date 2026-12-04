/**
 * Scenario: the language sheet is the route the Display row opens, and it mounts the one shared
 * language list with the stored language chosen.
 *
 * Expected behaviour: the list shows the stored language as chosen, a tapped language is stored
 * and the sheet is left, so the athlete returns to Display with the new language on its row.
 */
import React from 'react';
import { fireEvent, render, waitFor } from '@testing-library/react-native';

import LanguageSheet from '@/app/sheets/language';
import { languageLabel } from '@/shared/app/LanguageStore';
import { goBack } from '@/shared/app/navigation';

const mockSetLanguage = jest.fn();
let mockLanguage = 'fr';

jest.mock('veloqrs', () => require('../__shared__/veloqrsStub'));
jest.mock('react-i18next', () => require('../__shared__/i18nMock').keysOnly());
jest.mock('@/shared/app', () => ({
  ...jest.requireActual('@/shared/app'),
  useTheme: () => ({ isDark: false }),
}));
jest.mock('@/shared/app/navigation', () => ({ goBack: jest.fn() }));
jest.mock('@/shared/app/LanguageStore', () => ({
  ...jest.requireActual('@/shared/app/LanguageStore'),
  useLanguageStore: (selector: (s: unknown) => unknown) =>
    selector({ language: mockLanguage, setLanguage: mockSetLanguage }),
}));

describe('the language sheet', () => {
  beforeEach(() => {
    mockLanguage = 'fr';
    mockSetLanguage.mockReset().mockResolvedValue(undefined);
    jest.mocked(goBack).mockClear();
  });

  it('shows the stored language as the chosen row', () => {
    const screen = render(<LanguageSheet />);
    const row = screen.getByLabelText(languageLabel('fr').label);
    expect(row.props.accessibilityState?.selected).toBe(true);
  });

  it('stores a tapped language and leaves the sheet', async () => {
    const screen = render(<LanguageSheet />);
    fireEvent.press(screen.getByTestId('language-de-CH'));
    await waitFor(() => expect(goBack).toHaveBeenCalledTimes(1));
    expect(mockSetLanguage).toHaveBeenCalledWith('de-CH');
  });
});
