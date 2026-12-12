import React from 'react';
import { AccessibilityInfo, Platform, StyleSheet } from 'react-native';
import { act, fireEvent, render, waitFor, within } from '@testing-library/react-native';
import type { ReactTestInstance } from 'react-test-renderer';
import * as Haptics from 'expo-haptics';
import { router } from 'expo-router';
import { BottomTabBar } from '@/shared/ui/BottomTabBar';
import type { OfflineIndicator } from '@/shared/app/NetworkContext';
import { watchOpaqueChrome } from '@/shared/app/ThemeProvider';
import { colors, darkColors } from '@/theme';
import { faceWeight } from '@/theme/typography';
import { DeviceAttribution } from '@/shared/ui/GarminAttribution';
import { SwipeableTabs, type SwipeableTab } from '@/shared/ui';
import {
  AA_TEXT,
  composite,
  contrastRatio,
  renderedTextColour,
} from '@/__tests__/__shared__/contrast';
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

const HIDDEN = { includeHiddenElements: true };

const touchHistory = {
  touchBank: [],
  numberActiveTouches: 0,
  indexOfSingleActiveTouch: -1,
  mostRecentTimeStamp: 0,
};

const grant = (node: ReactTestInstance) =>
  fireEvent(node, 'responderGrant', { touchHistory, nativeEvent: {}, persist: () => {} });

const endTouch = (node: ReactTestInstance) =>
  fireEvent(node, 'responderTerminate', { touchHistory, nativeEvent: {}, persist: () => {} });

let mockSegments: string[] = ['(tabs)'];

let mockPathname = '/';

let mockIsDark = false;

let mockIndicator: OfflineIndicator = 'none';

let mockInsets = { top: 0, bottom: 24, left: 0, right: 0 };

let mockThemeSource: () => object = () => ({ isDark: mockIsDark, preferOpaqueChrome: false });

const authState = { isAuthenticated: false, isDemoMode: false };

const SETTINGS_BADGE = 'bottom-tab-settingsTab-offline-badge';

const SETTINGS_ONLINE_LABEL = 'navigation.settingsTab';

const SETTINGS_OFFLINE_LABEL = 'navigation.settingsTab, navigation.offline';

const authStateChromeTextContrast = {
  isAuthenticated: true,
  isDemoMode: false,
  hideDemoBanner: false,
  setHideDemoBanner: () => {},
};

const THEMES = [
  { name: 'light', isDark: false, palette: colors },
  { name: 'dark', isDark: true, palette: darkColors },
] as const;

const SURFACES = {
  light: [colors.surface, colors.surfacePage, colors.surfaceInput],
  dark: [
    darkColors.surfacePage,
    darkColors.surface,
    darkColors.surfaceRaised,
    darkColors.surfaceRaised,
  ],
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

    vaultIt('renders nothing on a stack screen outside the tabs group', async () => {
      authState.isAuthenticated = true;
      mockSegments = ['backup-settings'];

      const { queryByTestId } = await render(<BottomTabBar />);

      expect(queryByTestId('bottom-tab-bar')).toBeNull();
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

    vaultIt('renders the destinations for a signed-in athlete', async () => {
      authState.isAuthenticated = true;

      const { getByTestId, getByLabelText } = await render(<BottomTabBar />);

      expect(getByTestId('bottom-tab-bar')).toBeTruthy();
      expect(getByLabelText('navigation.feed')).toBeTruthy();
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

    vaultIt('renders the destinations in demo mode', async () => {
      authState.isAuthenticated = true;
      authState.isDemoMode = true;

      const { getByTestId } = await render(<BottomTabBar />);

      expect(getByTestId('bottom-tab-bar')).toBeTruthy();
    });

    vaultIt(
      'switching tab fires one selection haptic and no impact, and the current tab fires none',
      async () => {
        authState.isAuthenticated = true;
        const { getByLabelText } = await render(<BottomTabBar />);

        await fireEvent.press(getByLabelText('navigation.feed'));
        expect(Haptics.selectionAsync).not.toHaveBeenCalled();

        await fireEvent.press(getByLabelText('navigation.fitness'));

        expect(Haptics.selectionAsync).toHaveBeenCalledTimes(1);
        expect(Haptics.impactAsync).not.toHaveBeenCalled();
      }
    );

    vaultIt('fires the selection haptic on Android too, and none for the current tab', async () => {
      const originalOS = Platform.OS;
      Platform.OS = 'android';
      try {
        authState.isAuthenticated = true;
        const { getByLabelText } = await render(<BottomTabBar />);

        await fireEvent.press(getByLabelText('navigation.feed'));
        expect(Haptics.performAndroidHapticsAsync).not.toHaveBeenCalled();

        await fireEvent.press(getByLabelText('navigation.fitness'));

        expect(Haptics.performAndroidHapticsAsync).toHaveBeenCalledTimes(1);
        expect(Haptics.performAndroidHapticsAsync).toHaveBeenCalledWith('segment-tick');
        expect(Haptics.selectionAsync).not.toHaveBeenCalled();
        expect(Haptics.impactAsync).not.toHaveBeenCalled();
      } finally {
        Platform.OS = originalOS;
      }
    });

    describe('the bar itself', () => {
      const TABS = [
        { key: 'feed', path: '/' },
        { key: 'fitness', path: '/fitness' },
        { key: 'map', path: '/map' },
        { key: 'insights', path: '/insights' },
        { key: 'settingsTab', path: '/settings' },
      ] as const;
      const THEMES = [
        { name: 'light', isDark: false, palette: colors },
        { name: 'dark', isDark: true, palette: darkColors },
      ] as const;
      const CASES = (['ios', 'android'] as const).flatMap((os) =>
        THEMES.map((theme) => ({ os, theme, name: theme.name }))
      );
      const originalOS = Platform.OS;

      beforeEach(() => {
        authState.isAuthenticated = true;
      });

      afterEach(() => {
        Platform.OS = originalOS;
      });

      async function glyph(key: string) {
        const { UNSAFE_getByProps } = await render(<BottomTabBar />);
        return UNSAFE_getByProps({ testID: `bottom-tab-${key}-glyph` }).props;
      }

      vaultIt.each(THEMES)(
        'draws on an opaque surface with a hairline and no fade in $name',
        async (theme) => {
          mockIsDark = theme.isDark;
          const { getByTestId, queryByTestId } = await render(<BottomTabBar />);

          expect(queryByTestId('bottom-tab-bar-gradient')).toBeNull();
          const surface = StyleSheet.flatten(getByTestId('bottom-tab-bar-surface').props.style);
          expect(surface.backgroundColor).toBe(theme.palette.surface);
          expect(surface.borderTopColor).toBe(theme.palette.border);
          expect(surface.borderTopWidth).toBeGreaterThan(0);
        }
      );

      vaultIt.each(TABS)(
        'fills the $key glyph when selected and outlines it when not',
        async (tab) => {
          mockPathname = tab.path;
          const selected = (await glyph(tab.key)).name;
          mockPathname = tab.path === '/' ? '/map' : '/';
          const unselected = (await glyph(tab.key)).name;

          expect(selected).not.toBe(unselected);
          expect(unselected).toMatch(/-outline$/);
          expect(`${selected}-outline`).toBe(unselected);
        }
      );

      vaultIt.each(CASES)(
        'draws the selected glyph in controlOn and the others in iconSecondary on $os in $name',
        async ({ os, theme }) => {
          Platform.OS = os;
          mockIsDark = theme.isDark;

          expect((await glyph('feed')).color).toBe(theme.palette.controlOn);
          expect((await glyph('fitness')).color).toBe(theme.palette.iconSecondary);
        }
      );

      vaultIt.each(THEMES)(
        'draws the selected label in textPrimary and the others in textSecondary in $name',
        async (theme) => {
          mockIsDark = theme.isDark;
          const { getByText } = await render(<BottomTabBar />);

          expect(StyleSheet.flatten(getByText('navigation.feed').props.style).color).toBe(
            theme.palette.textPrimary
          );
          expect(StyleSheet.flatten(getByText('navigation.fitness').props.style).color).toBe(
            theme.palette.textSecondary
          );
        }
      );

      vaultIt(
        'sets the selected label in the heaviest face and the others in the lightest',
        async () => {
          const { getByText } = await render(<BottomTabBar />);

          expect(StyleSheet.flatten(getByText('navigation.feed').props.style).fontWeight).toBe(
            faceWeight('700')
          );
          expect(StyleSheet.flatten(getByText('navigation.fitness').props.style).fontWeight).toBe(
            faceWeight('400')
          );
        }
      );

      vaultIt('keeps the selected label heavier than the rest with bold text on', async () => {
        expect(Number(faceWeight('700', true))).toBeGreaterThan(Number(faceWeight('400', true)));
      });

      vaultIt(
        'shrinks a long label to a 0.8 floor on one line rather than cutting it off',
        async () => {
          const { getByText } = await render(<BottomTabBar />);
          const label = getByText('navigation.fitness').props;

          expect(label.numberOfLines).toBe(1);
          expect(label.adjustsFontSizeToFit).toBe(true);
          expect(label.minimumFontScale).toBe(0.8);
        }
      );

      vaultIt.each(CASES)('draws no tinted indicator on $os in $name', async ({ os, theme }) => {
        Platform.OS = os;
        mockIsDark = theme.isDark;
        const { queryAllByTestId } = await render(<BottomTabBar />);

        expect(queryAllByTestId(/^bottom-tab-.*-indicator$/, HIDDEN)).toHaveLength(0);
      });

      vaultIt.each(CASES)(
        'draws no cap and no lift on the selected tab on $os in $name',
        async (c) => {
          Platform.OS = c.os;
          mockIsDark = c.theme.isDark;
          mockPathname = '/insights';
          const { queryAllByTestId, getByLabelText } = await render(<BottomTabBar />);

          expect(queryAllByTestId(/^bottom-tab-.*-cap$/, HIDDEN)).toHaveLength(0);
          const tab = getByLabelText('navigation.insights');
          const glyph = within(tab).UNSAFE_getByProps({ testID: 'bottom-tab-insights-glyph' });
          for (let at: ReactTestInstance | null = glyph; at && at !== tab; at = at.parent) {
            expect(StyleSheet.flatten(at.props.style ?? {}).transform).toBeUndefined();
          }
        }
      );

      vaultIt.each(CASES)('draws no ripple and no fade on a tab on $os in $name', async (c) => {
        Platform.OS = c.os;
        mockIsDark = c.theme.isDark;
        const { getByLabelText, UNSAFE_root } = await render(<BottomTabBar />);
        const tab = getByLabelText('navigation.fitness');
        const press = UNSAFE_root.find(
          (node) =>
            node.props.accessibilityLabel === 'navigation.fitness' && 'android_ripple' in node.props
        );

        await grant(tab);

        expect(press.props.android_ripple).toBeUndefined();
        expect(StyleSheet.flatten(getByLabelText('navigation.fitness').props.style).opacity).toBe(
          undefined
        );
      });

      vaultIt.each(CASES)(
        'brightens the pressed tab to the selected colours and lets go when the touch ends on $os in $name',
        async (c) => {
          Platform.OS = c.os;
          mockIsDark = c.theme.isDark;
          const { getByLabelText, getByText } = await render(<BottomTabBar />);
          const colourOf = () => ({
            glyph: getByLabelText('navigation.fitness').findByProps({
              testID: 'bottom-tab-fitness-glyph',
            }).props.color,
            label: StyleSheet.flatten(getByText('navigation.fitness').props.style).color,
          });

          expect(colourOf()).toEqual({
            glyph: c.theme.palette.iconSecondary,
            label: c.theme.palette.textSecondary,
          });
          await grant(getByLabelText('navigation.fitness'));
          expect(colourOf()).toEqual({
            glyph: c.theme.palette.controlOn,
            label: c.theme.palette.textPrimary,
          });
          await endTouch(getByLabelText('navigation.fitness'));
          // A press stays drawn for the pressability's minimum duration after the finger lifts.
          await waitFor(() =>
            expect(colourOf()).toEqual({
              glyph: c.theme.palette.iconSecondary,
              label: c.theme.palette.textSecondary,
            })
          );
        }
      );

      vaultIt(
        'keeps the outline glyph and the light label while pressed, until the tab is selected',
        async () => {
          const { getByLabelText, getByText } = await render(<BottomTabBar />);

          await grant(getByLabelText('navigation.fitness'));

          const glyph = getByLabelText('navigation.fitness').findByProps({
            testID: 'bottom-tab-fitness-glyph',
          }).props;
          expect(glyph.name).toMatch(/-outline$/);
          expect(StyleSheet.flatten(getByText('navigation.fitness').props.style).fontWeight).toBe(
            faceWeight('400')
          );
        }
      );
    });
  });

  describe('BottomTabBar offline badge', () => {
    beforeEach(() => {
      authState.isAuthenticated = true;
      mockIsDark = false;
    });

    vaultIt(
      'draws the network-off glyph on the Settings tab while offline, and says so in its label',
      async () => {
        mockIndicator = 'badge';

        const { getByLabelText, getByTestId } = await render(<BottomTabBar />);

        const settingsTab = getByLabelText(SETTINGS_OFFLINE_LABEL);
        expect(within(settingsTab).getByTestId(SETTINGS_BADGE)).toBeTruthy();
        expect(getByTestId(SETTINGS_BADGE)).toBeTruthy();
      }
    );

    vaultIt(
      'keeps the glyph while the offline pill is still showing, since the device is offline either way',
      async () => {
        mockIndicator = 'pill';

        const { getByLabelText } = await render(<BottomTabBar />);

        expect(
          within(getByLabelText(SETTINGS_OFFLINE_LABEL)).getByTestId(SETTINGS_BADGE)
        ).toBeTruthy();
      }
    );

    vaultIt('draws no glyph and no offline word while online', async () => {
      mockIndicator = 'none';

      const { getByLabelText, queryByTestId } = await render(<BottomTabBar />);

      expect(queryByTestId(SETTINGS_BADGE)).toBeNull();
      expect(getByLabelText(SETTINGS_ONLINE_LABEL)).toBeTruthy();
    });

    vaultIt('marks only the Settings tab, not the other four', async () => {
      mockIndicator = 'badge';

      const { getAllByRole } = await render(<BottomTabBar />);

      const tabs = getAllByRole('tab');
      expect(tabs).toHaveLength(5);
      const others = tabs.filter((tab) => tab.props.accessibilityLabel !== SETTINGS_OFFLINE_LABEL);
      expect(others).toHaveLength(4);
      for (const tab of others) {
        expect(within(tab).queryByTestId(/bottom-tab-.*-offline-badge/)).toBeNull();
      }
    });
  });

  describe('BottomTabBar with Reduce Transparency', () => {
    const originalOpaqueOS = Platform.OS;
    let stop: (() => void) | null = null;

    async function startWatch() {
      await act(async () => {
        stop = watchOpaqueChrome();
        await new Promise((resolve) => setImmediate(resolve));
      });
    }

    beforeEach(() => {
      authState.isAuthenticated = true;
      mockThemeSource = () => jest.requireActual('@/shared/app/useTheme').useTheme();
      Platform.OS = 'ios';
      jest.spyOn(AccessibilityInfo, 'isReduceTransparencyEnabled').mockResolvedValue(false);
      jest.spyOn(AccessibilityInfo, 'isDarkerSystemColorsEnabled').mockResolvedValue(false);
    });

    afterEach(() => {
      stop?.();
      stop = null;
      Platform.OS = originalOpaqueOS;
      jest.restoreAllMocks();
    });

    vaultIt('draws an opaque surface with a divider and no gradient', async () => {
      jest.spyOn(AccessibilityInfo, 'isReduceTransparencyEnabled').mockResolvedValue(true);
      await startWatch();

      const { getByTestId, queryByTestId } = await render(<BottomTabBar />);

      expect(queryByTestId('bottom-tab-bar-gradient')).toBeNull();
      const surface = StyleSheet.flatten(getByTestId('bottom-tab-bar-surface').props.style);
      expect(surface.backgroundColor).toMatch(/^#[0-9A-Fa-f]{6}$/);
      expect(surface.borderTopWidth).toBeGreaterThan(0);
    });

    vaultIt('draws the same opaque surface while the setting is off', async () => {
      await startWatch();

      const { getByTestId, queryByTestId } = await render(<BottomTabBar />);

      expect(queryByTestId('bottom-tab-bar-gradient')).toBeNull();
      const surface = StyleSheet.flatten(getByTestId('bottom-tab-bar-surface').props.style);
      expect(surface.backgroundColor).toMatch(/^#[0-9A-Fa-f]{6}$/);
      expect(surface.borderTopWidth).toBeGreaterThan(0);
    });
  });

  describe('BottomTabBar beside a side inset', () => {
    beforeEach(() => {
      authState.isAuthenticated = true;
    });

    vaultIt('pads the tab row by the side insets and leaves the surface full width', async () => {
      mockInsets = { top: 0, bottom: 21, left: 0, right: 38 };

      const { getByTestId } = await render(<BottomTabBar />);

      const row = StyleSheet.flatten(getByTestId('bottom-tab-row').props.style);
      expect(row.paddingLeft).toBe(0);
      expect(row.paddingRight).toBe(38);
      const surface = StyleSheet.flatten(getByTestId('bottom-tab-bar-surface').props.style);
      expect(surface).toMatchObject({ left: 0, right: 0 });
    });

    vaultIt('pads neither side on a window with no side inset', async () => {
      mockInsets = { top: 0, bottom: 24, left: 0, right: 0 };

      const { getByTestId } = await render(<BottomTabBar />);

      const row = StyleSheet.flatten(getByTestId('bottom-tab-row').props.style);
      expect(row.paddingLeft).toBe(0);
      expect(row.paddingRight).toBe(0);
    });
  });
});

vaultDescribe('chromeTextContrast', () => {
  beforeAll(() => {
    useVariant('expo-haptics', 1);
    useVariant('@/shared/ui/pressFeedback', 1);
    useVariant('expo-router', 1);
    useVariant('@/shared/app', 1);
    useVariant('@/shared/app/NetworkContext', 1);
    useVariant('@/shared/app/AuthStore', 1);
    useVariant('react-native-safe-area-context', 1);
  });

  /**
   * Scenario: the shared chrome drew its quieter text by dimming a text token,
   * through a style `opacity` or a colour built at an alpha, and the token test
   * measures the token rather than what lands. The tab bar's inactive labels were
   * black at 0.45, 3.27:1 over its scrim; the attribution line was
   * `textSecondary` at 0.7, 3.62:1; a slower-than-best tab badge was near-black
   * on grey, 2.29:1; and a tab count kept its light ink in dark, 1.93:1.
   *
   * Expected behaviour: every one of these texts clears 4.5:1 on the colour
   * actually behind it in both themes, measured after compositing, and the tab
   * bar's glyphs clear 3:1 as marks.
   */

  afterEach(() => {
    mockIsDark = false;
  });

  describe('the bottom tab bar', () => {
    // The bar is opaque, so what lands behind a label or a glyph is its surface, and the cap over
    // the selected glyph is that same surface.
    const MARK = 3;
    const originalOS = Platform.OS;

    afterEach(() => {
      Platform.OS = originalOS;
    });

    function surfaceOf(getByTestId: (id: string) => ReactTestInstance): string {
      return StyleSheet.flatten(getByTestId('bottom-tab-bar-surface').props.style).backgroundColor;
    }

    it.each(THEMES)(
      'labels clear 4.5:1 on its surface in the $name theme, selected and not',
      async (theme) => {
        mockIsDark = theme.isDark;
        const { getByTestId, getByText } = await render(<BottomTabBar />);
        const ground = surfaceOf(getByTestId);

        // The feed is the selected tab at `/`, the fitness tab an unselected one.
        const failing = ['navigation.feed', 'navigation.fitness'].flatMap((label) => {
          const colour = renderedTextColour(getByText(label).props.style, ground);
          const ratio = contrastRatio(colour, ground);
          return ratio >= AA_TEXT ? [] : [`${label} ${ratio.toFixed(2)}`];
        });

        expect(failing).toStrictEqual([]);
      }
    );

    const PLATFORMS = ['ios', 'android'] as const;
    const CASES = PLATFORMS.flatMap((os) =>
      THEMES.map((theme) => ({ os, theme, name: theme.name }))
    );

    it.each(CASES)(
      'glyphs clear 3:1 on its surface on $os in the $name theme, selected and not',
      async ({ os, theme }) => {
        Platform.OS = os;
        mockIsDark = theme.isDark;
        const { getByTestId, UNSAFE_getByProps } = await render(<BottomTabBar />);
        const ground = surfaceOf(getByTestId);

        const failing = ['feed', 'fitness'].flatMap((key) => {
          const ratio = contrastRatio(
            UNSAFE_getByProps({ testID: `bottom-tab-${key}-glyph` }).props.color,
            ground
          );
          return ratio >= MARK ? [] : [`${key} ${ratio.toFixed(2)}`];
        });

        expect(failing).toStrictEqual([]);
      }
    );
  });

  describe('the swipeable tab strip badges', () => {
    const TABS: SwipeableTab[] = [
      { key: 'active', label: 'Active', count: 11 },
      { key: 'counted', label: 'Counted', count: 22 },
      { key: 'plain', label: 'Plain', count: 3 },
    ];

    function renderStrip(isDark: boolean) {
      return render(
        <SwipeableTabs tabs={TABS} activeTab="active" onTabChange={jest.fn()} isDark={isDark}>
          {TABS.map((tab) => (
            <React.Fragment key={tab.key} />
          ))}
        </SwipeableTabs>
      );
    }

    /** The fill of the closest view behind a text, which is the badge it sits on. */
    function nearestFill(node: ReactTestInstance): string | undefined {
      for (let at: ReactTestInstance | null = node; at; at = at.parent) {
        const fill = StyleSheet.flatten(at.props.style ?? {}).backgroundColor;
        if (typeof fill === 'string') return fill;
      }
      return undefined;
    }

    it.each(THEMES)('clear 4.5:1 on their own fill in the $name theme', async (theme) => {
      const { getByText } = await renderStrip(theme.isDark);
      const page = theme.palette.surfacePage;

      const failing = ['11', '22', '3'].flatMap((text) => {
        const node = getByText(text);
        const fill = nearestFill(node);
        const ground = fill ? composite(fill, page) : page;
        const ratio = contrastRatio(renderedTextColour(node.props.style, ground), ground);
        return ratio >= AA_TEXT ? [] : [`${text} ${ratio.toFixed(2)}`];
      });

      expect(failing).toStrictEqual([]);
    });
  });

  describe('the Garmin trademark line', () => {
    it.each(THEMES)('clears 4.5:1 on every surface in the $name theme', async (theme) => {
      mockIsDark = theme.isDark;
      const { getByText } = await render(<DeviceAttribution deviceName="Garmin Edge 840" />);
      const style = getByText('attribution.garminTrademark').props.style;

      const worst = Math.min(
        ...SURFACES[theme.name].map((ground) =>
          contrastRatio(renderedTextColour(style, ground), ground)
        )
      );

      expect(worst).toBeGreaterThanOrEqual(AA_TEXT);
    });
  });
});
