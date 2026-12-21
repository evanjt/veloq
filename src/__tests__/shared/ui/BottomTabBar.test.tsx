import { fireEvent, render } from '@testing-library/react-native';
import { router } from 'expo-router';
import { BottomTabBar } from '@/shared/ui/BottomTabBar';
import type { OfflineIndicator } from '@/shared/app/NetworkContext';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';

jest.mock('expo-haptics', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('expo-haptics', [
    () => ({
      ...jest.requireActual('expo-haptics'),
      selectionAsync: jest.fn(() => Promise.resolve()),
      impactAsync: jest.fn(() => Promise.resolve()),
      performAndroidHapticsAsync: jest.fn(() => Promise.resolve()),
      ImpactFeedbackStyle: { Light: 'light' },
    }),
    () => ({
      ...jest.requireActual('expo-haptics'),
      selectionAsync: jest.fn(() => Promise.resolve()),
      impactAsync: jest.fn(() => Promise.resolve()),
      ImpactFeedbackStyle: { Light: 'light' },
    }),
  ])
);

jest.mock('@/shared/ui/pressFeedback', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/ui/pressFeedback', [
    () => ({
      ...jest.requireActual('@/shared/ui/pressFeedback'),
      pressRipple: { borderless: false },
    }),
    () => jest.requireActual('@/shared/ui/pressFeedback'),
  ])
);

jest.mock('expo-router', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('expo-router', [
    () => ({
      ...jest.requireActual('expo-router'),
      router: { navigate: jest.fn() },
      usePathname: () => mockPathname,
      useSegments: () => mockSegments,
    }),
    () => ({
      ...jest.requireActual('expo-router'),
      usePathname: () => '/',
      useSegments: () => ['(tabs)'],
    }),
  ])
);

jest.mock('@/shared/app', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/app', [
    () => ({
      useTheme: () => mockThemeSource(),
    }),
    () => ({
      useTheme: () => ({ isDark: mockIsDark }),
    }),
  ])
);

jest.mock('@/shared/app/NetworkContext', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/app/NetworkContext', [
    () => ({
      useOfflineIndicator: () => mockIndicator,
    }),
    () => jest.requireActual('@/shared/app/NetworkContext'),
  ])
);

jest.mock('@/shared/app/AuthStore', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/app/AuthStore', [
    () => ({
      useAuthStore: (selector: (s: typeof authState) => unknown) => selector(authState),
    }),
    () => ({
      useAuthStore: (selector: (s: typeof authStateChromeTextContrast) => unknown) =>
        selector(authStateChromeTextContrast),
    }),
  ])
);

jest.mock('react-native-safe-area-context', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('react-native-safe-area-context', [
    () => ({
      ...jest.requireActual('react-native-safe-area-context'),
      useSafeAreaInsets: () => mockInsets,
    }),
    () => ({
      ...jest.requireActual('react-native-safe-area-context'),
      useSafeAreaInsets: () => ({ top: 0, bottom: 24, left: 0, right: 0 }),
    }),
  ])
);

jest.mock('react-i18next', () => require('@/__tests__/__shared__/i18nMock').keysOnly());

let mockSegments: string[] = ['(tabs)'];

let mockPathname = '/';

let mockIsDark = false;

let mockIndicator: OfflineIndicator = 'none';

let mockInsets = { top: 0, bottom: 24, left: 0, right: 0 };

let mockThemeSource: () => object = () => ({ isDark: mockIsDark, preferOpaqueChrome: false });

const authState = { isAuthenticated: false, isDemoMode: false };

const SETTINGS_BADGE = 'bottom-tab-settingsTab-offline-badge';

const SETTINGS_ONLINE_LABEL = 'navigation.settingsTab';

const authStateChromeTextContrast = {
  isAuthenticated: true,
  isDemoMode: false,
  hideDemoBanner: false,
  setHideDemoBanner: () => {},
};

afterAll(settleVariants);

describe('BottomTabBar', () => {
  beforeAll(() => {
    useVariant('expo-haptics', 0);
    useVariant('@/shared/ui/pressFeedback', 0);
    useVariant('expo-router', 0);
    useVariant('@/shared/app', 0);
    useVariant('@/shared/app/NetworkContext', 0);
    useVariant('@/shared/app/AuthStore', 0);
    useVariant('react-native-safe-area-context', 0);
  });

  afterAll(() => {
    jest.restoreAllMocks();
  });

  /**
   * Scenario: the tab bar is mounted at the layout root, above the Stack, so it
   * paints over whatever screen is showing.
   *
   * Expected behaviour: a signed-out user gets no tabs. The five destinations
   * are unreachable without a session, and the bar's band collides with the
   * login card's footer line.
   */

  // A tab's glyph is decoration, hidden from the screen reader, so a query reaches it only here.

  // The ripple Android selects, so a tab is checked against the value it gets on that platform.

  // A touch as the responder system reports it, which is what drives a Pressable's pressed state.

  // The router refuses to navigate before an app root has rendered, and the bar renders alone.

  beforeEach(() => {
    mockIndicator = 'none';
    mockInsets = { top: 0, bottom: 24, left: 0, right: 0 };
    mockThemeSource = () => ({ isDark: mockIsDark, preferOpaqueChrome: false });
  });

  describe('BottomTabBar', () => {
    beforeEach(() => {
      authState.isAuthenticated = false;
      authState.isDemoMode = false;
      mockSegments = ['(tabs)'];
      mockPathname = '/';
      mockIsDark = false;
      jest.clearAllMocks();
    });

    it('renders nothing on the recording screen', async () => {
      authState.isAuthenticated = true;
      mockSegments = ['record'];

      const { queryByTestId } = await render(<BottomTabBar />);

      expect(queryByTestId('bottom-tab-bar')).toBeNull();
    });

    it('renders nothing without a session', async () => {
      const { queryByTestId } = await render(<BottomTabBar />);

      expect(queryByTestId('bottom-tab-bar')).toBeNull();
    });

    it('carries Settings as the fifth tab, under its own short label, and opens it', async () => {
      authState.isAuthenticated = true;
      const { getAllByRole, getByLabelText } = await render(<BottomTabBar />);

      expect(getAllByRole('tab').map((tab) => tab.props.accessibilityLabel)).toEqual([
        'navigation.feed',
        'navigation.fitness',
        'navigation.map',
        'navigation.insights',
        'navigation.settingsTab',
      ]);
      await fireEvent.press(getByLabelText('navigation.settingsTab'));
      expect(router.navigate).toHaveBeenCalledWith('/settings');
    });
  });

  describe('BottomTabBar while offline', () => {
    beforeEach(() => {
      authState.isAuthenticated = true;
      mockIsDark = false;
    });

    it.each(['pill', 'badge'] as const)(
      'draws no offline badge and keeps the plain Settings label at the %s stage',
      async (stage) => {
        mockIndicator = stage;

        const { getByLabelText, queryByTestId } = await render(<BottomTabBar />);

        expect(queryByTestId(SETTINGS_BADGE)).toBeNull();
        expect(getByLabelText(SETTINGS_ONLINE_LABEL)).toBeTruthy();
      }
    );
  });
});
