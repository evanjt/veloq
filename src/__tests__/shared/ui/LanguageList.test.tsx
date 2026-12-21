import { fireEvent, render } from '@testing-library/react-native';
import * as Localization from 'expo-localization';

import { SYSTEM_LANGUAGE } from '@/shared/app/LanguageStore';
import { LanguageList } from '@/shared/ui/LanguageList';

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

beforeEach(() => {
  (Localization.getLocales as jest.Mock).mockReturnValue([
    { languageTag: 'fr-FR', languageCode: 'fr' },
  ]);
});

describe('the System row', () => {
  it('stores the system choice when tapped', () => {
    const onSelect = jest.fn();
    const screen = render(<LanguageList language="de-CH" onSelect={onSelect} />);
    fireEvent.press(screen.getByTestId('language-system'));
    expect(onSelect).toHaveBeenCalledWith(SYSTEM_LANGUAGE);
  });
});
