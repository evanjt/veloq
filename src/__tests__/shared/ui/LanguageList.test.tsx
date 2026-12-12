import React from 'react';
import { Linking, Platform } from 'react-native';
import type { StyleProp, ViewStyle } from 'react-native';
import { act, fireEvent, render } from '@testing-library/react-native';
import * as Localization from 'expo-localization';

import { LanguagePicker } from '@/features/auth/components/LanguagePicker';
import {
  SYSTEM_LANGUAGE,
  getAvailableLanguages,
  useLanguageStore,
} from '@/shared/app/LanguageStore';
import { flattenStyle } from '@/shared/ui/flattenStyle';
import { LanguageList } from '@/shared/ui/LanguageList';
import { brand, colors, controlHeight, darkColors, layout } from '@/theme';

jest.mock('veloqrs', () => require('@/__tests__/__shared__/veloqrsStub'));
jest.mock('react-i18next', () => require('@/__tests__/__shared__/i18nMock').keysOnly());

jest.mock('@/shared/ui/haptics', () => ({
  selection: jest.fn(),
  light: jest.fn(),
  medium: jest.fn(),
  success: jest.fn(),
}));

let mockIsDark = false;
jest.mock('@/shared/app', () => ({
  ...jest.requireActual('@/shared/app'),
  useTheme: () => ({ isDark: mockIsDark }),
}));

beforeEach(() => {
  mockIsDark = false;
});

const GOLDS = Object.entries(brand)
  .filter(([name]) => name.toLowerCase().includes('gold'))
  .map(([, value]) => String(value).toUpperCase());

function styleOf(node: { props: { style?: StyleProp<ViewStyle> } }): ViewStyle {
  return flattenStyle<ViewStyle>(node.props.style);
}

function expectNoGold(style: { borderColor?: unknown; backgroundColor?: unknown }) {
  expect(GOLDS).not.toContain(String(style.borderColor).toUpperCase());
  expect(GOLDS).not.toContain(String(style.backgroundColor).toUpperCase());
}

vaultDescribe.each([
  ['light', false],
  ['dark', true],
] as const)('dialect mark in the %s theme', (_mode, isDark) => {
  const palette = isDark ? darkColors : colors;

  beforeEach(() => {
    mockIsDark = isDark;
  });

  vaultIt('outlines an unselected dialect chip with the control outline, not gold', async () => {
    const screen = await render(<LanguageList language="de-DE" onSelect={jest.fn()} />);
    const dialect = styleOf(screen.getByLabelText('CH, settings.dialect'));
    const plain = styleOf(screen.getByLabelText('GB'));
    expectNoGold(dialect);
    expect(dialect.borderColor).toBe(palette.controlBoundary);
    expect(dialect.borderWidth).toBe(plain.borderWidth);
    expect(dialect.backgroundColor).toBe(plain.backgroundColor);
  });

  vaultIt('draws a selected dialect as the plain selected chip', async () => {
    const screen = await render(<LanguageList language="en-AU" onSelect={jest.fn()} />);
    const selectedDialect = styleOf(screen.getByLabelText('AU, settings.dialect'));
    const unselectedPlain = styleOf(screen.getByLabelText('GB'));
    expectNoGold(selectedDialect);
    expect(selectedDialect.backgroundColor).toBe(palette.controlOn);
    expect(selectedDialect.borderColor).toBe(palette.focusRing);
    expect(selectedDialect.borderWidth).toBe(unselectedPlain.borderWidth);
  });

  vaultIt('keeps the key under the list, its swatch drawn with the same outline', async () => {
    const screen = await render(<LanguageList language="de-DE" onSelect={jest.fn()} />);
    expect(screen.getByText('settings.dialect', { includeHiddenElements: true })).toBeTruthy();
    const swatch = screen.getByTestId('language-dialect-key-swatch', {
      includeHiddenElements: true,
    });
    const swatchStyle = styleOf(swatch);
    expectNoGold(swatchStyle);
    expect(swatchStyle.borderColor).toBe(palette.controlBoundary);
  });

  vaultIt(
    'keeps the login button on the faint divider for a language with no dialect',
    async () => {
      await act(async () => {
        useLanguageStore.setState({ language: 'de-DE' });
      });
      const screen = await render(<LanguagePicker />);
      const button = styleOf(screen.getByTestId('login-language-button'));
      expect(button.borderColor).toBe(palette.border);
    }
  );

  vaultIt('marks the login button for a chosen dialect without gold', async () => {
    await act(async () => {
      useLanguageStore.setState({ language: 'en-AU' });
    });
    const screen = await render(<LanguagePicker />);
    const button = styleOf(screen.getByTestId('login-language-button'));
    expectNoGold(button);
    expect(button.borderColor).toBe(palette.controlBoundary);
    await fireEvent.press(screen.getByTestId('login-language-button'));
    expect(screen.getByLabelText('AU, settings.dialect')).toBeTruthy();
  });
});

vaultDescribe('variant chips', () => {
  const haptics = jest.requireMock('@/shared/ui/haptics') as Record<string, jest.Mock>;

  beforeEach(() => {
    mockIsDark = false;
    jest.clearAllMocks();
  });

  vaultIt('draws a variant as the shared selector chip', async () => {
    const screen = await render(<LanguageList language="de-DE" onSelect={jest.fn()} />);
    const plain = styleOf(screen.getByLabelText('GB'));
    expect(plain.borderRadius).toBe(layout.borderRadiusFull);
    expect(plain.minHeight).toBe(controlHeight.chip);
  });

  vaultIt('ticks once when a press chooses a variant, and not on the chosen one', async () => {
    const onSelect = jest.fn();
    const screen = await render(<LanguageList language="en-GB" onSelect={onSelect} />);
    await fireEvent.press(screen.getByLabelText('GB'));
    expect(haptics.selection).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByLabelText('AU, settings.dialect'));
    expect(haptics.selection).toHaveBeenCalledTimes(1);
    expect(onSelect).toHaveBeenLastCalledWith('en-AU');
  });
});

const offered = getAvailableLanguages()
  .flatMap((group) => group.languages)
  .flatMap((lang) => (lang.variants ? lang.variants.map((v) => v.value) : [lang.value]));

vaultDescribe('LanguageList by value', () => {
  vaultIt.each(offered)('selects %s from the control keyed by its code', (code) => {
    const onSelect = jest.fn();
    const screen = render(<LanguageList language="en-GB" onSelect={onSelect} />);
    fireEvent.press(screen.getByTestId(`language-${code}`));
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(onSelect).toHaveBeenCalledWith(code);
  });

  vaultIt('keeps Portuguese (Portugal) apart from the Portuguese row, which selects Brazil', () => {
    const onSelect = jest.fn();
    const screen = render(<LanguageList language="en-GB" onSelect={onSelect} />);
    expect(screen.getAllByTestId('language-pt')).toHaveLength(1);
    fireEvent.press(screen.getByTestId('language-pt'));
    expect(onSelect).toHaveBeenCalledWith('pt');
  });
});

const firstLanguage = getAvailableLanguages()[0].languages[0].label;

beforeEach(() => {
  (Localization.getLocales as jest.Mock).mockReturnValue([
    { languageTag: 'fr-FR', languageCode: 'fr' },
  ]);
});

const selected = (screen: ReturnType<typeof render>, label: string) =>
  screen.getByLabelText(label).props.accessibilityState?.selected;

describe('the System row', () => {
  vaultIt('comes before every language and names the phone language', () => {
    const screen = render(<LanguageList language="de-CH" onSelect={jest.fn()} />);
    const row = screen.getByTestId('language-system');
    const all = screen.UNSAFE_root.findAll((n) => n.props.accessibilityRole === 'button');
    expect(all[0].props.testID).toBe('language-system');
    expect(all.findIndex((n) => n.props.accessibilityLabel === firstLanguage)).toBeGreaterThan(0);
    expect(row.props.accessibilityLabel).toContain('Français');
  });

  it('stores the system choice when tapped', () => {
    const onSelect = jest.fn();
    const screen = render(<LanguageList language="de-CH" onSelect={onSelect} />);
    fireEvent.press(screen.getByTestId('language-system'));
    expect(onSelect).toHaveBeenCalledWith(SYSTEM_LANGUAGE);
  });

  vaultIt('is the only row chosen while the app follows the phone', () => {
    const screen = render(<LanguageList language={SYSTEM_LANGUAGE} onSelect={jest.fn()} />);
    expect(screen.getByTestId('language-system').props.accessibilityState?.selected).toBe(true);
    expect(selected(screen, 'Français')).toBe(false);
  });

  vaultIt('is not chosen while a language is picked', () => {
    const screen = render(<LanguageList language="fr" onSelect={jest.fn()} />);
    expect(screen.getByTestId('language-system').props.accessibilityState?.selected).toBe(false);
    expect(selected(screen, 'Français')).toBe(true);
  });
});

describe("the app's page in the Settings app", () => {
  const os = Platform.OS;
  afterEach(() => {
    Platform.OS = os;
  });

  vaultIt('is offered on iOS and opens the settings page', () => {
    Platform.OS = 'ios';
    const openSettings = jest.spyOn(Linking, 'openSettings').mockResolvedValue(undefined);
    const screen = render(<LanguageList language="fr" onSelect={jest.fn()} />);
    fireEvent.press(screen.getByTestId('language-open-settings'));
    expect(openSettings).toHaveBeenCalledTimes(1);
    openSettings.mockRestore();
  });

  vaultIt('is not offered on Android, whose own page lists the app from its locale config', () => {
    Platform.OS = 'android';
    const screen = render(<LanguageList language="fr" onSelect={jest.fn()} />);
    expect(screen.queryByTestId('language-open-settings')).toBeNull();
  });
});
