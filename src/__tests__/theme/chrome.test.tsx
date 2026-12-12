import React from 'react';
import { StyleSheet, type TextStyle, type ViewStyle, Platform } from 'react-native';
import { render, screen } from '@testing-library/react-native';
import { CircleOptionRow, circleOptionColumns, circleOptionSize } from '@/shared/ui/CircleOption';
import { ErrorState } from '@/shared/ui/ErrorState';
import { ExplanationCard } from '@/shared/ui/ExplanationCard';
import { PermissionNotice } from '@/shared/ui/PermissionNotice';
import {
  SignalStatus,
  signalColor,
  signalGround,
  type SignalLevel,
} from '@/shared/ui/SignalStatus';
import { SwipeableTabs, type SwipeableTab } from '@/shared/ui';
import {
  controlHeight,
  layout,
  spacing,
  stroke,
  typography,
  colors,
  darkColors,
  verdictColor,
} from '@/theme';
import type { ReactTestInstance } from 'react-test-renderer';
import { BottomTabBar } from '@/shared/ui/BottomTabBar';
import { DeviceAttribution } from '@/shared/ui/GarminAttribution';
import { AA_TEXT, composite, contrastRatio, renderedTextColour } from '../__shared__/contrast';
import { EngineInitBanner } from '@/shared/app/EngineInitBanner';
import { widgetPalette } from '@/shared/theme/widgetTheme';
import { settleVariants, useVariant } from '../__shared__/moduleVariants';

jest.mock('@/shared/app', () =>
  require('../__shared__/moduleVariants').variants('@/shared/app', [
    () => ({ useTheme: () => ({ isDark: false }) }),
    () => ({
      useTheme: () => ({ isDark: mockIsDark }),
    }),
  ])
);

jest.mock('@/shared/app/useTheme', () =>
  require('../__shared__/moduleVariants').variants('@/shared/app/useTheme', [
    () => ({ useTheme: () => ({ isDark: false }) }),
    () => jest.requireActual('@/shared/app/useTheme'),
    () => ({
      useTheme: () => ({ isDark: mockIsDark }),
    }),
  ])
);

jest.mock('@/shared/app/openExternal', () =>
  require('../__shared__/moduleVariants').variants('@/shared/app/openExternal', [
    () => ({ openExternal: jest.fn() }),
    () => jest.requireActual('@/shared/app/openExternal'),
  ])
);

jest.mock('@/shared/app/permissions', () =>
  require('../__shared__/moduleVariants').variants('@/shared/app/permissions', [
    () => ({ openAppSettings: jest.fn() }),
    () => jest.requireActual('@/shared/app/permissions'),
  ])
);

jest.mock('react-i18next', () =>
  require('../__shared__/moduleVariants').variants('react-i18next', [
    () => require('../__shared__/i18nMock').keysOnly(),
    () => jest.requireActual('react-i18next'),
  ])
);

jest.mock('expo-haptics', () =>
  require('../__shared__/moduleVariants').variants('expo-haptics', [
    () => ({
      ...jest.requireActual('expo-haptics'),
      impactAsync: jest.fn(),
      ImpactFeedbackStyle: { Light: 'light' },
    }),
    () => ({
      ...jest.requireActual('expo-haptics'),
      selectionAsync: jest.fn(() => Promise.resolve()),
      impactAsync: jest.fn(() => Promise.resolve()),
      ImpactFeedbackStyle: { Light: 'light' },
    }),
    () => jest.requireActual('expo-haptics'),
  ])
);

jest.mock('expo-router', () =>
  require('../__shared__/moduleVariants').variants(
    'expo-router',
    [
      () => jest.requireActual('expo-router'),
      () => ({
        ...jest.requireActual('expo-router'),
        usePathname: () => '/',
        useSegments: () => ['(tabs)'],
      }),
    ],
    1
  )
);

jest.mock('@/shared/app/AuthStore', () =>
  require('../__shared__/moduleVariants').variants(
    '@/shared/app/AuthStore',
    [
      () => jest.requireActual('@/shared/app/AuthStore'),
      () => ({
        useAuthStore: (selector: (s: typeof authState) => unknown) => selector(authState),
      }),
    ],
    1
  )
);

jest.mock('react-native-safe-area-context', () =>
  require('../__shared__/moduleVariants').variants(
    'react-native-safe-area-context',
    [
      () => ({
        ...jest.requireActual('react-native-safe-area-context'),
        ...require('react-native-safe-area-context/jest/mock').default,
      }),
      () => ({
        ...jest.requireActual('react-native-safe-area-context'),
        useSafeAreaInsets: () => ({ top: 0, bottom: 24, left: 0, right: 0 }),
      }),
    ],
    1
  )
);

jest.mock('@/shared/native/engineStatus', () =>
  require('../__shared__/moduleVariants').variants(
    '@/shared/native/engineStatus',
    [
      () => jest.requireActual('@/shared/native/engineStatus'),
      () => ({
        useEngineStatus: (select: (s: typeof mockStatus) => unknown) => select(mockStatus),
      }),
    ],
    1
  )
);

type Role = keyof typeof typography;

const flat = (node: { props: { style?: unknown } }) =>
  (StyleSheet.flatten(node.props.style as never) ?? {}) as TextStyle & ViewStyle;

function face(style: TextStyle) {
  return {
    fontSize: style.fontSize,
    fontWeight: style.fontWeight,
    lineHeight: style.lineHeight,
    letterSpacing: style.letterSpacing ?? 0,
    textTransform: style.textTransform,
  };
}

function expectRole(text: string, role: Role) {
  expect(face(flat(screen.getByText(text)))).toEqual(face(typography[role]));
}

let mockIsDark = false;

const authState = {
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

function luminance(hex: string): number {
  const lin = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2];
}

function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

const mockStatus = { initFailed: true, initFailureReason: null, requestRetry: jest.fn() };

const LEVELS: SignalLevel[] = ['ok', 'warn', 'bad'];

afterAll(settleVariants);

vaultDescribe('chromeNamedStyles', () => {
  beforeAll(() => {
    useVariant('@/shared/app', 0);
    useVariant('@/shared/app/useTheme', 0);
    useVariant('@/shared/app/openExternal', 0);
    useVariant('@/shared/app/permissions', 0);
    useVariant('react-i18next', 0);
    useVariant('expo-haptics', 0);
    useVariant('expo-router', 0);
    useVariant('@/shared/app/AuthStore', 0);
    useVariant('react-native-safe-area-context', 0);
    useVariant('@/shared/native/engineStatus', 0);
  });

  /**
   * Scenario: a shared chrome component read only the size off a text role, or
   * spread a role and then set its own weight, line height or letter spacing, so
   * the text it drew was none of the scale's named styles; and a chip, a line or
   * a notice drew its corners at a radius the guide does not give that kind.
   * Expected behaviour: every text these components draw is one named style,
   * taken whole, and each surface sits on its rung of the radius scale.
   */

  /**
   * The properties that together say which named style a text is drawn in. Paper's
   * `Text` sets a letter spacing of 0 itself, which draws the same as none.
   */

  describe('chrome text draws a named style whole', () => {
    it('sets the signal chip label in badge and the line label in bodySmallBold', async () => {
      await render(
        <>
          <SignalStatus level="ok" icon="satellite-variant" label="Fix 4 m" variant="chip" />
          <SignalStatus level="warn" icon="satellite-variant" label="Weak fix" variant="line" />
          <SignalStatus level="idle" icon="satellite-variant" label="No fix" />
        </>
      );
      expectRole('Fix 4 m', 'badge');
      expectRole('Weak fix', 'bodySmallBold');
      expectRole('No fix', 'badge');
    });

    it('sets a picture option name in caption, and the chosen one in captionBold', async () => {
      await render(
        <CircleOptionRow
          options={[
            { value: 'moss', label: 'Moss', render: () => null },
            { value: 'slate', label: 'Slate', render: () => null },
          ]}
          value="slate"
          onValueChange={jest.fn()}
          maxSize={64}
        />
      );
      expectRole('Moss', 'caption');
      expectRole('Slate', 'captionBold');
    });

    it('sets the inline failure reason in caption', async () => {
      await render(
        <ErrorState
          variant="inline"
          error={{ tag: 'Busy', message: 'a job is running' }}
          onRetry={jest.fn()}
        />
      );
      for (const node of screen.getAllByText('engine.failure.busy')) {
        expect(face(flat(node))).toEqual(face(typography.caption));
      }
    });

    it('sets the explanation title, rows, lead-in and links heading in their styles', async () => {
      await render(
        <ExplanationCard
          title="How the tide is read"
          rows={[{ key: 'ebb', label: 'Ebb', text: 'the falling water' }]}
          links={{
            heading: 'Further reading',
            items: [{ key: 'chart', label: 'Tide chart', url: 'https://example.org' }],
          }}
        />
      );
      expectRole('How the tide is read', 'cardTitle');
      expectRole('Ebb', 'captionBold');
      expect(face(flat(screen.getByText(/the falling water/)))).toEqual(face(typography.caption));
      expectRole('Further reading', 'sectionHeader');
    });
  });

  describe('chrome surfaces sit on their radius rung', () => {
    it('rounds the signal chip fully and the signal line at the inline-control rung', async () => {
      await render(
        <>
          <SignalStatus level="ok" icon="bluetooth" label="Cadence" variant="chip" testID="chip" />
          <SignalStatus level="bad" icon="bluetooth" label="Lost" variant="line" testID="line" />
        </>
      );
      expect(flat(screen.getByTestId('chip')).borderRadius).toBe(layout.borderRadiusFull);
      expect(flat(screen.getByTestId('line')).borderRadius).toBe(layout.borderRadiusMd);
    });

    it('rounds the permission notice at the card rung, as every in-screen notice', async () => {
      await render(
        <PermissionNotice
          outcome="askable"
          reason="Location is off"
          icon="map-marker-off"
          onAllow={jest.fn()}
          testID="notice"
        />
      );
      expect(flat(screen.getByTestId('notice')).borderRadius).toBe(layout.borderRadius);
    });

    it('rounds a tab count badge fully', async () => {
      const tabs = [
        { key: 'kelp', label: 'Kelp', count: 7 },
        { key: 'reef', label: 'Reef' },
      ];
      await render(
        <SwipeableTabs tabs={tabs} activeTab="kelp" onTabChange={jest.fn()} isDark={false}>
          {tabs.map((tab) => (
            <React.Fragment key={tab.key} />
          ))}
        </SwipeableTabs>
      );
      expect(flat(screen.getByTestId('tab-badge-kelp')).borderRadius).toBe(layout.borderRadiusFull);
    });
  });

  describe('the picture option ring', () => {
    it('rings the chosen option at the selected-ring width', async () => {
      await render(
        <CircleOptionRow
          options={[{ value: 'moss', label: 'Moss', testID: 'swatch-moss', render: () => null }]}
          value="moss"
          onValueChange={jest.fn()}
          maxSize={64}
        />
      );
      const circle = screen.getByTestId('swatch-moss-circle');
      const ring = circle.parent?.parent ?? circle;
      expect(flat(ring as never).borderWidth).toBe(stroke.two);
    });

    it('never draws a circle smaller than a button is tall', () => {
      expect(circleOptionSize(120, 6, 64)).toBe(controlHeight.button);
    });

    it('keeps every option on one line at the normal text size', () => {
      expect(circleOptionColumns(4, 1)).toBe(4);
    });

    it('drops to two columns past the dense cap, then one past double, so a name is not split inside a word', () => {
      expect(circleOptionColumns(4, 1.5)).toBe(2);
      expect(circleOptionColumns(4, 2.5)).toBe(1);
      expect(circleOptionColumns(1, 2.5)).toBe(1);
    });

    it('gives each circle its share of the row less the ring on either side', () => {
      expect(circleOptionSize(400, 4, 200)).toBe(
        Math.floor((400 - spacing.sm * 3) / 4 - stroke.two * 2)
      );
    });
  });
});

vaultDescribe('chromeTextContrast', () => {
  beforeAll(() => {
    useVariant('@/shared/app', 1);
    useVariant('@/shared/app/useTheme', 1);
    useVariant('@/shared/app/openExternal', 1);
    useVariant('@/shared/app/permissions', 1);
    useVariant('react-i18next', 0);
    useVariant('expo-haptics', 1);
    useVariant('expo-router', 1);
    useVariant('@/shared/app/AuthStore', 1);
    useVariant('react-native-safe-area-context', 1);
    useVariant('@/shared/native/engineStatus', 0);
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

vaultDescribe('signalMarkTone', () => {
  beforeAll(() => {
    useVariant('@/shared/app', 1);
    useVariant('@/shared/app/useTheme', 2);
    useVariant('@/shared/app/openExternal', 1);
    useVariant('@/shared/app/permissions', 1);
    useVariant('react-i18next', 1);
    useVariant('expo-haptics', 2);
    useVariant('expo-router', 0);
    useVariant('@/shared/app/AuthStore', 0);
    useVariant('react-native-safe-area-context', 0);
    useVariant('@/shared/native/engineStatus', 1);
  });

  /**
   * Scenario: the signal status line drew its icon and label in the raw fill
   * palette (`success` 2.28:1, `warning` 2.15:1, `error` 3.38:1 on white), and
   * the engine banner drew its alert icon in a tone chosen for a light ground on
   * a dark amber banner (2.11:1).
   *
   * Expected behaviour: every signal level's mark clears the bar on the surface
   * it sits on in both themes, the banner's alert icon clears 3:1 on the banner
   * ground, and the widget's upward trend is the positive rung of the ladder.
   */

  describe.each([
    ['light', false],
    ['dark', true],
  ] as const)('signalColor in the %s theme', (_name, isDark) => {
    it.each(LEVELS)('keeps %s at 4.5:1 on its chip ground', (level) => {
      expect(
        contrast(signalColor(level, isDark), signalGround(level, isDark).bg)
      ).toBeGreaterThanOrEqual(4.5);
    });
  });

  it.each([
    ['light', false],
    ['dark', true],
  ])(
    'draws the engine banner alert icon at 3:1 on the banner ground in the %s theme',
    async (_name, isDark) => {
      mockIsDark = isDark;
      const { UNSAFE_getByProps, getByTestId } = await render(<EngineInitBanner />);
      const icon = UNSAFE_getByProps({ name: 'alert-circle-outline' });
      const color = StyleSheet.flatten(icon.props.style)?.color ?? icon.props.color;
      const ground = StyleSheet.flatten(
        getByTestId('engine-init-banner').props.style
      ).backgroundColor;

      expect(contrast(color, ground)).toBeGreaterThanOrEqual(3);
    }
  );

  it('draws the widget upward trend from the positive rung in both themes', () => {
    expect(widgetPalette.light.trendUp).toBe(verdictColor('positive', false));
    expect(widgetPalette.dark.trendUp).toBe(verdictColor('positive', true));
  });
});
