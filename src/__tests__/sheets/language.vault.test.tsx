import React from 'react';
import { fireEvent, render, waitFor } from '@testing-library/react-native';
import type { RenderResult } from '@testing-library/react-native';
import { LanguagePicker } from '@/features/auth/components/LanguagePicker';
import LanguageSheet from '@/app/sheets/language';
import { getAvailableLanguages, languageLabel } from '@/shared/app/LanguageStore';
import { goBack } from '@/shared/app/navigation';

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

let mockLanguage = 'en-GB';

const languages = getAvailableLanguages().flatMap((g) => g.languages);

const firstLabel = languages[0].label;

const lastLabel = languages[languages.length - 1].label;

/** Every rendered string, in tree order. */
function textsInOrder(screen: RenderResult): string[] {
  const out: string[] = [];
  const walk = (node: unknown) => {
    if (node == null) return;
    if (typeof node === 'string') {
      out.push(node);
      return;
    }
    if (Array.isArray(node)) {
      node.forEach(walk);
      return;
    }
    const children = (node as { children?: unknown }).children;
    if (children) walk(children);
  };
  walk(screen.toJSON());
  return out;
}

function expectKeyBelowList(screen: RenderResult) {
  const texts = textsInOrder(screen);
  const keyAt = texts.lastIndexOf('settings.dialect');
  expect(keyAt).toBeGreaterThan(-1);
  expect(keyAt).toBeGreaterThan(texts.indexOf(lastLabel));
  expect(texts.slice(0, texts.indexOf(firstLabel))).not.toContain('settings.dialect');
  expect(texts.slice(texts.indexOf(firstLabel), keyAt)).not.toContain('settings.dialect');
}

function expectDialectChipsSaySo(screen: RenderResult) {
  expect(screen.getByLabelText('CH, settings.dialect')).toBeTruthy();
  expect(screen.getByLabelText('AU, settings.dialect')).toBeTruthy();
  expect(screen.getByLabelText('DE')).toBeTruthy();
  expect(screen.getByLabelText('GB')).toBeTruthy();
}

const mockSetLanguage = jest.fn();

/**
 * Scenario: the language list marks two variants (CH, AU) as dialects with an outline and
 * explains that outline with a key.
 * Expected behaviour: the key sits below the last language row rather than inside a row, so it
 * never reads as a label on the first language, and each dialect chip says it is a dialect in
 * its own accessibility label. The login picker and the language sheet draw the same list.
 */
describe('language list dialect key', () => {
  it('puts the key under the login picker list, not beside its first language', async () => {
    const screen = await render(<LanguagePicker />);
    await fireEvent.press(screen.getByTestId('login-language-button'));
    expectKeyBelowList(screen);
    expectDialectChipsSaySo(screen);
  });

  it.each(['en-GB', 'en-AU'])(
    'puts the key under the language sheet list with %s chosen',
    (language) => {
      mockLanguage = language;
      const screen = render(<LanguageSheet />);
      expectKeyBelowList(screen);
      expectDialectChipsSaySo(screen);
    }
  );
});

/**
 * Scenario: the language sheet is the route the Display row opens, and it mounts the one shared
 * language list with the stored language chosen.
 *
 * Expected behaviour: the list shows the stored language as chosen, a tapped language is stored
 * and the sheet is left, so the athlete returns to Display with the new language on its row.
 */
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
