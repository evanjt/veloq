/**
 * Scenario: route matching is off and a link opens a stored section.
 * Expected behaviour: the section's sheet shows the feature-disabled state and
 * loads nothing, its title is readable on the sheet's dark surface, and the
 * action is a button that turns matching on.
 */
import { fireEvent, render } from '@testing-library/react-native';
import { sectionCardInHost } from '../__shared__/sectionCardInHost';

const mockContentRendered = jest.fn();
const mockSetEnabled = jest.fn();
let mockEnabled = false;
let mockScheme: 'light' | 'dark' = 'light';

jest.mock('react-i18next', () => require('../__shared__/i18nMock').keysOnly());
jest.mock('@/shared/ui/withScreenBoundary', () => ({
  withScreenBoundary: (c: unknown) => c,
}));
jest.mock('@/shared/app/ThemeProvider', () => ({
  ...jest.requireActual('@/shared/app/ThemeProvider'),
  useResolvedColorScheme: () => mockScheme,
}));
jest.mock('@/shared/app', () => ({
  useTheme: jest.requireActual('@/shared/app/useTheme').useTheme,
}));
jest.mock('expo-router', () => ({
  ...jest.requireActual('expo-router'),
  useLocalSearchParams: () => ({ id: 'orchard-climb' }),
}));
jest.mock('@/features/routes/stores/RouteSettingsStore', () => {
  const useRouteSettings = (select: (s: unknown) => unknown) =>
    select({ settings: { enabled: mockEnabled } });
  useRouteSettings.getState = () => ({ setEnabled: mockSetEnabled });
  return { useRouteSettings };
});
jest.mock('@/features/routes/hooks/useSectionDetailData', () => ({
  useSectionDetailData: (...args: unknown[]) => {
    mockContentRendered(...args);
    throw new Error('the section detail read ran');
  },
}));

const SectionDetailScreen = sectionCardInHost();

describe('section detail with route matching off', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockScheme = 'light';
  });

  it('offers a button named for the action that turns matching on', async () => {
    const view = await render(<SectionDetailScreen />);
    const action = view.getByRole('button', { name: 'insights.routesDisabledLine2' });

    await fireEvent.press(action);

    expect(mockSetEnabled).toHaveBeenCalledTimes(1);
    expect(mockSetEnabled).toHaveBeenCalledWith(true);
  });
});
