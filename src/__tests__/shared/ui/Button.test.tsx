import React from 'react';
import { Platform, ScrollView, StyleSheet, Text } from 'react-native';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { Button, ToggleButton, ToggleButtonRow, paint } from '@/shared/ui/Button';
import {
  colors,
  darkColors,
  iconSize,
  layout,
  opacity,
  spacing,
  stroke,
  typography,
  controlHeight,
  sectionNumberInk,
  sectionPalette,
  sectionPaletteInk,
  swipeAction,
} from '@/theme';
import { MIN_TAP_TARGET } from '@/theme/spacing';
import { initialiseI18n } from '@/i18n';
import { IconButton } from '@/shared/ui/IconButton';
import { FeedFilterChips, FeedRangePresets } from '@/features/activity/components/FeedFilterChips';
import { layout as layoutButton } from '@/theme/layout';
import type { ReactTestInstance } from 'react-test-renderer';
import { focusRing } from '@/shared/ui/pressFeedback';
import { Row } from '@/shared/ui/Row';
import { SwitchRow } from '@/shared/ui/SwitchRow';
import { TextLink } from '@/shared/ui/TextLink';
import { md3DarkScheme, md3LightScheme } from '@/theme/md3Scheme';
import { badgePaint } from '@/shared/ui/Badge';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';

jest.mock('@/shared/ui/haptics', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/ui/haptics', [
    () => ({
      selection: jest.fn(),
      light: jest.fn(),
      medium: jest.fn(),
      success: jest.fn(),
    }),
    () => jest.requireActual('@/shared/ui/haptics'),
  ])
);

jest.mock('@/shared/app', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/app', [
    () => ({
      useTheme: () => ({ isDark: mockIsDark }),
    }),
    () => jest.requireActual('@/shared/app'),
  ])
);

jest.mock('@/shared/ui/buttonShapes', () =>
  require('@/__tests__/__shared__/moduleVariants').variants('@/shared/ui/buttonShapes', [
    () => ({
      useButtonShapes: () => mockButtonShapes,
    }),
    () => jest.requireActual('@/shared/ui/buttonShapes'),
  ])
);

jest.mock('@/shared/app/useTheme', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    '@/shared/app/useTheme',
    [
      () => jest.requireActual('@/shared/app/useTheme'),
      () => ({ useTheme: () => ({ isDark: false }) }),
    ],
    1
  )
);

jest.mock('react-native/Libraries/Utilities/Platform', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    'react-native/Libraries/Utilities/Platform',
    [
      () => jest.requireActual('react-native/Libraries/Utilities/Platform'),
      () => {
        const actual = jest.requireActual('react-native/Libraries/Utilities/Platform');
        return {
          ...actual,
          __esModule: true,
          default: {
            ...actual.default,
            OS: 'android',
            select: (spec: Record<string, unknown>) =>
              'android' in spec ? spec.android : 'native' in spec ? spec.native : spec.default,
          },
        };
      },
    ]
  )
);

jest.mock('expo-haptics', () =>
  require('@/__tests__/__shared__/moduleVariants').variants(
    'expo-haptics',
    [
      () => jest.requireActual('expo-haptics'),
      () => ({
        ...jest.requireActual('expo-haptics'),
        impactAsync: jest.fn(() => Promise.resolve()),
        selectionAsync: jest.fn(() => Promise.resolve()),
        ImpactFeedbackStyle: { Light: 'light', Medium: 'medium' },
      }),
    ],
    1
  )
);

let mockIsDark = false;

let mockButtonShapes = false;

function contrastRatio(a: string, b: string): number {
  const luminance = (hex: string) => {
    const [r, g, bl] = [1, 3, 5]
      .map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
      .map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
  };
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

function flatten(style: unknown): Record<string, number | string> {
  return Object.assign({}, ...[style].flat(Infinity).filter(Boolean)) as Record<
    string,
    number | string
  >;
}

function styleOf(node: { props: { style?: unknown } }) {
  return flatten(node.props.style);
}

function reachHeight(node: {
  props: { style?: unknown; hitSlop?: { top?: number; bottom?: number } };
}): number {
  const { hitSlop } = node.props;
  return Number(styleOf(node).minHeight ?? 0) + (hitSlop?.top ?? 0) + (hitSlop?.bottom ?? 0);
}

function over(color: string, ground: string): string {
  const hex = (h: string) => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16));
  const rgba = color.match(/rgba?\(([^)]+)\)/);
  if (!rgba) return color;
  const [r, g, b, a = 1] = rgba[1].split(',').map(Number);
  const base = hex(ground);
  return (
    '#' +
    [r, g, b]
      .map((c, i) => Math.round(c * a + base[i] * (1 - a)))
      .map((c) => c.toString(16).padStart(2, '0'))
      .join('')
  );
}

const OPTIONS = [
  { value: 'a', label: 'Alpha', testID: 'chip-a' },
  { value: 'b', label: 'Beta', testID: 'chip-b' },
] as const;

const LONG_OPTIONS = [
  { value: 'one', label: 'Tidal range over the season', testID: 'chip-one' },
  { value: 'two', label: 'Salinity by depth', testID: 'chip-two' },
  { value: 'three', label: 'Plankton bloom calendar', testID: 'chip-three' },
  { value: 'four', label: 'Current speed', testID: 'chip-four' },
  { value: 'five', label: 'Kelp cover', testID: 'chip-five' },
] as const;

const MARK = 3;

type Slop = number | { top?: number; bottom?: number; left?: number; right?: number } | undefined;

type Node = { props: { style?: unknown; hitSlop?: Slop } };

function styleOfButton(node: Node): Record<string, number | string | undefined> {
  const resolved =
    typeof node.props.style === 'function'
      ? (node.props.style as (state: { pressed: boolean }) => unknown)({ pressed: false })
      : node.props.style;
  return StyleSheet.flatten(resolved as never) as Record<string, number | string | undefined>;
}

function slopOn(slop: Slop, side: 'top' | 'bottom' | 'left' | 'right'): number {
  if (typeof slop === 'number') return slop;
  return slop?.[side] ?? 0;
}

function drawnHeight(node: Node): number {
  const style = styleOfButton(node);
  return Math.max(Number(style.height ?? 0), Number(style.minHeight ?? 0));
}

function drawnWidth(node: Node): number {
  const style = styleOfButton(node);
  return Math.max(Number(style.width ?? 0), Number(style.minWidth ?? 0));
}

function reachHeightButton(node: Node): number {
  return (
    drawnHeight(node) + slopOn(node.props.hitSlop, 'top') + slopOn(node.props.hitSlop, 'bottom')
  );
}

function reachWidth(node: Node): number {
  return (
    drawnWidth(node) + slopOn(node.props.hitSlop, 'left') + slopOn(node.props.hitSlop, 'right')
  );
}

function chipShape(node: Node) {
  const style = styleOfButton(node);
  return {
    height: drawnHeight(node),
    borderRadius: style.borderRadius,
    borderWidth: style.borderWidth ?? 0,
    paddingHorizontal: style.paddingHorizontal,
  };
}

const ring = (outlineColor: string) => ({
  outlineWidth: stroke.two,
  outlineStyle: 'solid',
  outlineColor,
  outlineOffset: spacing.xxs,
});

const noop = () => {};

const controls: [string, () => React.ReactElement][] = [
  ['Button', () => <Button testID="target" label="Plant" onPress={noop} />],
  ['ToggleButton', () => <ToggleButton testID="target" label="Pears" onPress={noop} />],
  [
    'IconButton',
    () => (
      <IconButton testID="target" accessibilityLabel="Prune" onPress={noop}>
        <Text>x</Text>
      </IconButton>
    ),
  ],
  ['TextLink', () => <TextLink testID="target" label="Orchard map" onPress={noop} />],
  [
    'Row',
    () => (
      <Row testID="target" onPress={noop} accessibilityLabel="Hedgerow" behaviour="navigate">
        <Text>Hedgerow</Text>
      </Row>
    ),
  ],
  [
    'SwitchRow',
    () => <SwitchRow testID="target" title="Frost alerts" value={false} onValueChange={noop} />,
  ],
];

function outlineOf(target: ReactTestInstance) {
  return StyleSheet.flatten(target.props.style)?.outlineColor;
}

const AA_TEXT = 4.5;

function expectReadable(name: string, ink: string, ground: string) {
  const ratio = contrastRatio(ink, ground);
  expect(`${name} ${ratio.toFixed(2)}`).toBe(`${name} ${Math.max(ratio, AA_TEXT).toFixed(2)}`);
}

const THEMES = [
  ['light', false, colors],
  ['dark', true, darkColors],
] as const;

afterAll(settleVariants);

describe('Button', () => {
  beforeAll(() => {
    useVariant('@/shared/ui/haptics', 0);
    useVariant('@/shared/app', 0);
    useVariant('@/shared/ui/buttonShapes', 0);
    useVariant('@/shared/app/useTheme', 0);
    useVariant('react-native/Libraries/Utilities/Platform', 0);
    useVariant('expo-haptics', 0);
  });

  /**
   * Scenario: the app had no button. 113 files rendered a `TouchableOpacity`, 55
   * a `Pressable`, and 124 distinct `StyleSheet` keys matching `button` were the
   * variant list nobody had written down.
   *
   * Expected behaviour: one `Button` with four variants and two sizes, drawn
   * from tokens only, that refuses a press while disabled or loading and whose
   * drawn height plus hit slop reaches the platform's own tap-target minimum.
   * `ToggleButton` carries a selected state that is readable without colour,
   * because colour alone is not a state.
   */

  describe('label contrast', () => {
    afterEach(() => {
      mockIsDark = false;
    });

    for (const isDark of [false, true]) {
      const theme = isDark ? 'dark' : 'light';
      it(`keeps every variant's label at 4.5:1 in the ${theme} theme, a transparent one on each ground it sits on`, async () => {
        mockIsDark = isDark;
        const palette = isDark ? darkColors : colors;
        const pageGrounds = [palette.surface, palette.surfacePage, palette.surfaceInput];
        for (const variant of ['primary', 'secondary', 'ghost', 'destructive'] as const) {
          const { getByTestId } = await render(
            <Button label="x" variant={variant} onPress={() => {}} testID="b" />
          );
          const ground = styleOf(getByTestId('b')).backgroundColor as string;
          const ink = styleOf(getByTestId('b-label')).color as string;
          for (const under of ground === 'transparent' ? pageGrounds : [ground]) {
            expect(contrastRatio(ink, under)).toBeGreaterThanOrEqual(4.5);
          }
        }
      });

      it(`keeps a selected ToggleButton label at 4.5:1 in the ${theme} theme`, async () => {
        mockIsDark = isDark;
        const { getByTestId } = await render(
          <ToggleButton label="x" selected onPress={() => {}} testID="t" />
        );
        const ground = styleOf(getByTestId('t')).backgroundColor as string;
        const ink = styleOf(getByTestId('t-label')).color as string;
        expect(contrastRatio(ink, ground)).toBeGreaterThanOrEqual(4.5);
      });

      // The chip draws on whatever surface holds it, and an unselected chip's
      // ground is a wash laid over that surface, so each surface is a ground.
      const surfaces = isDark
        ? [
            darkColors.surfacePage,
            darkColors.surface,
            darkColors.surfaceRaised,
            darkColors.surfaceRaised,
          ]
        : [colors.surface, colors.surfacePage, colors.surfaceInput];

      for (const selected of [false, true]) {
        const state = selected ? 'selected' : 'unselected';
        it(`keeps a ToggleButton's label and count at 4.5:1 when ${state}, in the ${theme} theme`, async () => {
          mockIsDark = isDark;
          const { getByTestId } = await render(
            <ToggleButton label="x" count={12} selected={selected} onPress={() => {}} testID="t" />
          );
          const fill = styleOf(getByTestId('t')).backgroundColor as string;

          const failing = surfaces.flatMap((surface) => {
            const ground = over(fill, surface);
            return (['t-label', 't-count'] as const).flatMap((id) => {
              const ratio = contrastRatio(
                over(styleOf(getByTestId(id)).color as string, ground),
                ground
              );
              return ratio >= 4.5 ? [] : [`${id} on ${surface} ${ratio.toFixed(2)}`];
            });
          });

          expect(failing).toStrictEqual([]);
        });
      }
    }
  });

  /** A colour, `#rrggbb` or `rgba(...)`, laid over an opaque `#rrggbb` ground. */

  describe('Button', () => {
    vaultIt('draws the primary variant from tokens, with no literal of its own', async () => {
      const { getByTestId } = await render(<Button label="Save" onPress={() => {}} testID="b" />);

      const style = styleOf(getByTestId('b'));
      expect(style.backgroundColor).toBe(colors.actionPrimary);
      expect(style.borderRadius).toBe(layout.borderRadiusMd);
      expect(style.paddingHorizontal).toBe(spacing.md);
    });

    vaultIt('gives each variant its own ground and border', async () => {
      const grounds = [];
      for (const variant of ['primary', 'secondary', 'ghost', 'destructive'] as const) {
        const { getByTestId } = await render(
          <Button label="x" variant={variant} onPress={() => {}} testID="b" />
        );
        grounds.push(styleOf(getByTestId('b')).backgroundColor);
      }

      expect(grounds[0]).toBe(colors.actionPrimary);
      expect(grounds[1]).toBe(colors.surface);
      expect(grounds[2]).toBe('transparent');
      expect(grounds[3]).toBe(colors.errorText);
      expect(new Set(grounds).size).toBe(4);
    });

    vaultIt('sizes sm and md apart, and both from the type scale', async () => {
      const { getByTestId: sm } = await render(
        <Button label="x" size="sm" onPress={() => {}} testID="b" />
      );
      const { getByTestId: md } = await render(<Button label="x" onPress={() => {}} testID="b" />);

      expect(styleOf(sm('b')).paddingVertical).toBeLessThan(
        styleOf(md('b')).paddingVertical as number
      );
      expect(styleOf(sm('b-label')).fontSize).toBe(typography.bodySmall.fontSize);
      expect(styleOf(md('b-label')).fontSize).toBe(typography.body.fontSize);
    });

    vaultIt(
      'draws a small button as a smaller copy of the medium one: semibold, padded 12 a side',
      async () => {
        const { getByTestId: sm } = await render(
          <Button label="x" size="sm" onPress={() => {}} testID="b" />
        );
        const { getByTestId: md } = await render(
          <Button label="x" onPress={() => {}} testID="b" />
        );

        expect(styleOf(sm('b')).paddingHorizontal).toBe(spacing.smPlus);
        expect(styleOf(sm('b-label')).fontWeight).toBe('600');
        expect(styleOf(sm('b-label')).fontWeight).toBe(styleOf(md('b-label')).fontWeight);
        expect(styleOf(md('b')).paddingHorizontal).toBe(spacing.md);
        expect(styleOf(md('b-label')).fontWeight).toBe(typography.bodyBold.fontWeight);
      }
    );

    vaultIt(
      'reaches the platform tap-target minimum through hit slop, at either size',
      async () => {
        for (const size of ['sm', 'md'] as const) {
          const { getByTestId } = await render(
            <Button label="x" size={size} onPress={() => {}} testID="b" />
          );
          expect(reachHeight(getByTestId('b'))).toBeGreaterThanOrEqual(layout.minTapTarget);
        }
      }
    );

    vaultIt('takes the platform minimum, 44 on iOS against 48 on Android', () => {
      expect(MIN_TAP_TARGET).toEqual({ ios: 44, android: 48 });
      expect(layout.minTapTarget).toBe(
        MIN_TAP_TARGET[Platform.OS === 'android' ? 'android' : 'ios']
      );
    });

    it('tells a screen reader what the press does when the label alone does not', async () => {
      const { getByTestId } = await render(
        <Button label="x" accessibilityHint="Opens the editor" onPress={jest.fn()} testID="b" />
      );

      expect(getByTestId('b').props.accessibilityHint).toBe('Opens the editor');
    });

    it('does not fire onPress while disabled', async () => {
      const onPress = jest.fn();
      const { getByTestId } = await render(
        <Button label="x" disabled onPress={onPress} testID="b" />
      );

      await fireEvent.press(getByTestId('b'));

      expect(onPress).not.toHaveBeenCalled();
      expect(getByTestId('b').props.accessibilityState.disabled).toBe(true);
    });

    it('does not fire onPress while loading, and says it is busy', async () => {
      const onPress = jest.fn();
      const { getByTestId, queryByText } = await render(
        <Button label="Save" loading onPress={onPress} testID="b" />
      );

      await fireEvent.press(getByTestId('b'));

      expect(onPress).not.toHaveBeenCalled();
      expect(getByTestId('b').props.accessibilityState.busy).toBe(true);
      expect(getByTestId('b-spinner')).toBeTruthy();
      expect(queryByText('Save')).not.toBeNull();
    });

    vaultIt(
      'keeps its label in the layout while loading, hidden, with the spinner laid over it',
      async () => {
        const { getByTestId } = await render(
          <Button
            label="Upload"
            icon="cloud-upload-outline"
            loading
            onPress={() => {}}
            testID="b"
          />
        );
        const idle = await render(
          <Button label="Upload" icon="cloud-upload-outline" onPress={() => {}} testID="i" />
        );

        // The label row is laid out the same way loading or not, so the button keeps its width.
        expect(styleOf(getByTestId('b-content'))).toEqual({
          ...styleOf(idle.getByTestId('i-content')),
          opacity: 0,
        });
        expect(styleOf(getByTestId('b-spinner-frame')).position).toBe('absolute');
        expect(getByTestId('b-spinner').props.color).toBe(styleOf(getByTestId('b-label')).color);
      }
    );

    it.each([
      ['sm', iconSize.sm],
      ['md', iconSize.md],
    ] as const)('draws a %s glyph at its icon rung in the label colour', async (size, px) => {
      for (const isDark of [false, true]) {
        mockIsDark = isDark;
        for (const variant of ['primary', 'secondary', 'ghost', 'destructive'] as const) {
          const { getByTestId, UNSAFE_getByType } = await render(
            <Button
              label="Sign in"
              icon="login"
              size={size}
              variant={variant}
              onPress={() => {}}
              testID="b"
            />
          );
          const glyph = UNSAFE_getByType(MaterialCommunityIcons);
          expect(glyph.props.name).toBe('login');
          expect(glyph.props.size).toBe(px);
          expect(glyph.props.color).toBe(styleOf(getByTestId('b-label')).color);
        }
      }
      mockIsDark = false;
    });

    vaultIt(
      'draws a ToggleButton glyph at the small rung in its label ink, chosen or not',
      async () => {
        for (const selected of [false, true]) {
          const { getByTestId, UNSAFE_getByType } = await render(
            <ToggleButton
              label="Heart rate"
              icon="heart-pulse"
              selected={selected}
              onPress={() => {}}
              testID="t"
            />
          );
          const glyph = UNSAFE_getByType(MaterialCommunityIcons);
          expect(glyph.props.size).toBe(iconSize.sm);
          expect(glyph.props.color).toBe(styleOf(getByTestId('t-label')).color);
        }
      }
    );

    vaultIt('draws a chosen ink only when the glyph asks for one', async () => {
      const { UNSAFE_getByType } = await render(
        <Button
          label="Trend"
          icon={{ name: 'minus', ink: colors.chartPink }}
          variant="ghost"
          onPress={() => {}}
        />
      );
      expect(UNSAFE_getByType(MaterialCommunityIcons).props.color).toBe(colors.chartPink);
    });

    it('fires once when it is neither', async () => {
      const onPress = jest.fn();
      const { getByTestId } = await render(<Button label="x" onPress={onPress} testID="b" />);

      await fireEvent.press(getByTestId('b'));

      expect(onPress).toHaveBeenCalledTimes(1);
    });

    vaultIt('is a button to a screen reader, labelled by its own text', async () => {
      const { getByTestId } = await render(<Button label="Save" onPress={() => {}} testID="b" />);

      expect(getByTestId('b').props.accessibilityRole).toBe('button');
      expect(getByTestId('b').props.accessibilityLabel).toBe('Save');
    });

    vaultIt(
      'wraps a long label inside its row and grows, rather than cutting it at large text',
      async () => {
        const label = 'Wiederherstellen aus einer gespeicherten Sicherungskopie jetzt';
        for (const size of ['sm', 'md'] as const) {
          const { getByTestId } = await render(
            <Button label={label} size={size} onPress={() => {}} testID="b" />
          );
          const text = getByTestId('b-label');

          expect(text.props.numberOfLines).toBeUndefined();
          expect(styleOf(text).flexShrink).toBe(1);
          expect(styleOf(text).textAlign).toBe('center');
          expect(styleOf(getByTestId('b')).height).toBeUndefined();
        }
      }
    );

    vaultIt('carries an expanded state when it opens something, and none otherwise', async () => {
      const closed = await render(
        <Button label="x" expanded={false} onPress={() => {}} testID="b" />
      );
      expect(closed.getByTestId('b').props.accessibilityState).toMatchObject({ expanded: false });

      const open = await render(<Button label="y" expanded onPress={() => {}} testID="c" />);
      expect(open.getByTestId('c').props.accessibilityState).toMatchObject({ expanded: true });

      const plain = await render(<Button label="z" onPress={() => {}} testID="d" />);
      expect(plain.getByTestId('d').props.accessibilityState.expanded).toBeUndefined();
    });
  });

  describe('ToggleButton', () => {
    vaultIt('marks the selected state to a screen reader, not only in colour', async () => {
      const { getByTestId } = await render(
        <ToggleButton label="Distance" selected onPress={() => {}} testID="t" />
      );

      expect(getByTestId('t').props.accessibilityRole).toBe('button');
      expect(getByTestId('t').props.accessibilityState.selected).toBe(true);
    });

    for (const isDark of [false, true]) {
      const palette = isDark ? darkColors : colors;
      const theme = isDark ? 'dark' : 'light';
      const surfaces = isDark
        ? [
            darkColors.surfacePage,
            darkColors.surface,
            darkColors.surfaceRaised,
            darkColors.surfaceRaised,
          ]
        : [colors.surfacePage, colors.surface, colors.surfaceInput];

      it(`fills the chosen chip with the on role and the others with the neutral fill, in the ${theme} theme`, async () => {
        mockIsDark = isDark;
        const { getByTestId: on } = await render(
          <ToggleButton label="x" selected onPress={() => {}} testID="t" />
        );
        const { getByTestId: off } = await render(
          <ToggleButton label="x" onPress={() => {}} testID="t" />
        );
        mockIsDark = false;

        expect(styleOf(on('t')).backgroundColor).toBe(palette.controlOn);
        expect(styleOf(off('t')).backgroundColor).toBe(palette.fillNeutral);
      });

      it(`tells the chosen chip by a 3:1 mark on every surface, so the state survives greyscale, in the ${theme} theme`, async () => {
        mockIsDark = isDark;
        const { getByTestId: on } = await render(
          <ToggleButton label="x" selected onPress={() => {}} testID="t" />
        );
        const { getByTestId: off } = await render(
          <ToggleButton label="x" onPress={() => {}} testID="t" />
        );
        mockIsDark = false;

        for (const surface of surfaces) {
          const unselected = over(styleOf(off('t')).backgroundColor as string, surface);
          const fill = over(styleOf(on('t')).backgroundColor as string, surface);
          const outline = over(styleOf(on('t')).borderColor as string, surface);
          const step = Math.max(
            contrastRatio(fill, unselected),
            contrastRatio(outline, unselected)
          );
          expect(step).toBeGreaterThanOrEqual(3);
        }
        expect(styleOf(on('t')).borderWidth).toBe(styleOf(off('t')).borderWidth);
      });
    }

    for (const isDark of [false, true]) {
      const palette = isDark ? darkColors : colors;
      const theme = isDark ? 'dark' : 'light';

      it(`draws a leading mark in its own colour in both states, with the label in the state's ink, in the ${theme} theme`, async () => {
        mockIsDark = isDark;
        const { getByTestId: on } = await render(
          <ToggleButton label="x" mark="#2E8B57" selected onPress={() => {}} testID="t" />
        );
        const { getByTestId: off } = await render(
          <ToggleButton label="x" mark="#2E8B57" onPress={() => {}} testID="t" />
        );
        mockIsDark = false;

        for (const chip of [on, off]) {
          const dot = styleOf(chip('t-mark'));
          expect(dot.backgroundColor).toBe('#2E8B57');
          expect(dot.width).toBe(spacing.sm);
          expect(dot.height).toBe(spacing.sm);
          expect(dot.borderWidth ?? 0).toBe(0);
        }
        expect(styleOf(on('t')).backgroundColor).toBe(palette.controlOn);
        expect(styleOf(on('t-label')).color).toBe(colors.textOnFill);
        expect(styleOf(off('t-label')).color).toBe(palette.textSecondary);
      });
    }

    vaultIt('draws no mark when none is given', async () => {
      const { queryByTestId } = await render(
        <ToggleButton label="x" selected onPress={() => {}} testID="t" />
      );

      expect(queryByTestId('t-mark')).toBeNull();
    });

    vaultIt(
      'fills a chosen accent chip with the fill and sets its label in the ink given with it',
      async () => {
        const { getByTestId } = await render(
          <ToggleButton
            label="x"
            selected
            accent={{ fill: '#F2D16B', ink: '#1A1A1A' }}
            onPress={() => {}}
            testID="t"
          />
        );

        expect(styleOf(getByTestId('t')).backgroundColor).toBe('#F2D16B');
        expect(styleOf(getByTestId('t-label')).color).toBe('#1A1A1A');
      }
    );

    vaultIt('refuses an accent fill without its ink at compile time', () => {
      const fillAlone = (
        // @ts-expect-error a fill without its ink falls back to an ink chosen for another ground
        <ToggleButton label="x" accent={{ fill: '#F2D16B' }} onPress={() => {}} />
      );
      const looseFill = (
        // @ts-expect-error the fill is part of the accent pair, never a prop of its own
        <ToggleButton label="x" fill="#F2D16B" onPress={() => {}} />
      );

      expect([fillAlone, looseFill]).toHaveLength(2);
    });

    vaultIt('keeps 8 pt between the drawn edges of adjacent chips in a row', async () => {
      const { toJSON } = await render(
        <ToggleButtonRow
          options={[
            { value: 'a', label: 'A', testID: 'a' },
            { value: 'b', label: 'B', testID: 'b' },
          ]}
          value="a"
          onValueChange={() => {}}
        />
      );

      const row = toJSON() as { props: { style?: unknown } };
      expect(styleOf(row).gap).toBe(spacing.sm);
    });

    vaultIt('keeps a chip label on one line, since chips sit in a horizontal row', async () => {
      const { getByTestId } = await render(
        <ToggleButton label="A long option label" count={3} onPress={() => {}} testID="t" />
      );

      expect(getByTestId('t-label').props.numberOfLines).toBe(1);
    });

    vaultIt('reaches the tap target through hit slop like every other button', async () => {
      const { getByTestId } = await render(
        <ToggleButton label="x" onPress={() => {}} testID="t" />
      );

      expect(reachHeight(getByTestId('t'))).toBeGreaterThanOrEqual(layout.minTapTarget);
    });

    it('does not fire while disabled', async () => {
      const onPress = jest.fn();
      const { getByTestId } = await render(
        <ToggleButton label="x" disabled onPress={onPress} testID="t" />
      );

      await fireEvent.press(getByTestId('t'));

      expect(onPress).not.toHaveBeenCalled();
    });
  });

  describe('selection haptic', () => {
    const haptics = jest.requireMock('@/shared/ui/haptics') as Record<string, jest.Mock>;

    beforeEach(() => jest.clearAllMocks());

    it('ticks once when a press selects an unselected chip', async () => {
      const onPress = jest.fn();
      const { getByTestId } = await render(
        <ToggleButton label="x" selected={false} onPress={onPress} testID="t" />
      );
      await fireEvent.press(getByTestId('t'));
      expect(haptics.selection).toHaveBeenCalledTimes(1);
      expect(onPress).toHaveBeenCalledTimes(1);
    });

    it('stays still when the chip pressed is already the chosen one', async () => {
      const onPress = jest.fn();
      const { getByTestId } = await render(
        <ToggleButton label="x" selected onPress={onPress} testID="t" />
      );
      await fireEvent.press(getByTestId('t'));
      expect(haptics.selection).not.toHaveBeenCalled();
      expect(onPress).toHaveBeenCalledTimes(1);
    });

    it('neither ticks nor fires while disabled', async () => {
      const onPress = jest.fn();
      const { getByTestId } = await render(
        <ToggleButton label="x" disabled onPress={onPress} testID="t" />
      );
      await fireEvent.press(getByTestId('t'));
      expect(haptics.selection).not.toHaveBeenCalled();
      expect(onPress).not.toHaveBeenCalled();
    });

    it('ticks once per change in a row, and a press on the chosen option reports nothing', async () => {
      const onValueChange = jest.fn();
      const { getByTestId } = await render(
        <ToggleButtonRow
          options={[
            { value: 'a', label: 'A', testID: 'a' },
            { value: 'b', label: 'B', testID: 'b' },
          ]}
          value="a"
          onValueChange={onValueChange}
        />
      );
      await fireEvent.press(getByTestId('a'));
      expect(onValueChange).not.toHaveBeenCalled();
      expect(haptics.selection).not.toHaveBeenCalled();

      await fireEvent.press(getByTestId('b'));
      expect(onValueChange).toHaveBeenCalledWith('b');
      expect(haptics.selection).toHaveBeenCalledTimes(1);
    });
  });

  describe('destructive press haptic', () => {
    const haptics = jest.requireMock('@/shared/ui/haptics') as Record<string, jest.Mock>;

    beforeEach(() => jest.clearAllMocks());

    it('fires one medium impact and the caller press for a destructive button', async () => {
      const onPress = jest.fn();
      const { getByTestId } = await render(
        <Button label="Remove" variant="destructive" onPress={onPress} testID="b" />
      );
      await fireEvent.press(getByTestId('b'));
      expect(haptics.medium).toHaveBeenCalledTimes(1);
      expect(onPress).toHaveBeenCalledTimes(1);
      expect(haptics.light).not.toHaveBeenCalled();
      expect(haptics.success).not.toHaveBeenCalled();
    });

    it('leaves the haptic to the confirm when the press only opens one', async () => {
      const onPress = jest.fn();
      const { getByTestId } = await render(
        <Button label="Delete" variant="destructive" opensConfirm onPress={onPress} testID="b" />
      );
      await fireEvent.press(getByTestId('b'));
      expect(onPress).toHaveBeenCalledTimes(1);
      expect(haptics.medium).not.toHaveBeenCalled();
    });

    it.each(['primary', 'secondary', 'ghost'] as const)(
      'fires no haptic for a %s button',
      async (variant) => {
        const onPress = jest.fn();
        const { getByTestId } = await render(
          <Button label="Go" variant={variant} onPress={onPress} testID="b" />
        );
        await fireEvent.press(getByTestId('b'));
        expect(onPress).toHaveBeenCalledTimes(1);
        for (const fn of Object.values(haptics)) expect(fn).not.toHaveBeenCalled();
      }
    );

    it.each([{ disabled: true }, { loading: true }])(
      'fires neither the haptic nor the press for a destructive button that is %o',
      async (state) => {
        const onPress = jest.fn();
        const { getByTestId } = await render(
          <Button label="Remove" variant="destructive" onPress={onPress} testID="b" {...state} />
        );
        await fireEvent.press(getByTestId('b'));
        expect(onPress).not.toHaveBeenCalled();
        expect(haptics.medium).not.toHaveBeenCalled();
      }
    );
  });

  describe('ghost button under Button Shapes', () => {
    afterEach(() => {
      mockButtonShapes = false;
      mockIsDark = false;
    });

    it('draws the secondary edge in each theme when the setting is on', () => {
      for (const isDark of [false, true]) {
        const palette = isDark ? darkColors : colors;
        const ghost = paint('ghost', isDark, true);
        expect(ghost.borderColor).toBe(palette.controlBoundary);
        expect(ghost.borderWidth).toBe(stroke.one);
        expect(ghost.borderColor).toBe(paint('secondary', isDark, true).borderColor);
        expect(ghost.backgroundColor).toBe('transparent');
        expect(ghost.color).toBe(palette.actionLink);
      }
    });

    it('keeps the same border width with the setting off, so turning it on moves no layout', () => {
      const off = paint('ghost', false, false);
      expect(off.borderColor).toBe('transparent');
      expect(off.borderWidth).toBe(stroke.one);
    });

    it('changes no other variant', () => {
      for (const variant of ['primary', 'secondary', 'destructive'] as const) {
        for (const isDark of [false, true]) {
          expect(paint(variant, isDark, true)).toEqual(paint(variant, isDark, false));
        }
      }
    });

    it('draws the edge on a rendered ghost button when the setting is on', async () => {
      mockButtonShapes = true;
      const { getByTestId } = await render(
        <Button label="Create account" variant="ghost" onPress={() => {}} testID="b" />
      );
      const style = styleOf(getByTestId('b'));
      expect(style.borderColor).toBe(colors.controlBoundary);
      expect(style.borderWidth).toBe(stroke.one);
    });

    it('draws no edge on a rendered ghost button when the setting is off', async () => {
      const { getByTestId } = await render(
        <Button label="Create account" variant="ghost" onPress={() => {}} testID="b" />
      );
      const style = styleOf(getByTestId('b'));
      expect(style.borderColor).toBe('transparent');
      expect(style.borderWidth).toBe(stroke.one);
    });
  });

  describe('ToggleButton line key', () => {
    it('draws a solid key as one bar, filled in the line colour while drawn and hollow once hidden', async () => {
      const drawn = await render(
        <ToggleButton
          label="Current"
          lineKey={{ color: '#112233', drawn: true }}
          onPress={() => {}}
          testID="k"
        />
      );
      const filled = styleOf(drawn.getByTestId('k-key'));
      expect(filled.backgroundColor).toBe('#112233');
      expect(filled.borderColor).toBe('#112233');
      drawn.unmount();

      const hidden = await render(
        <ToggleButton
          label="Current"
          lineKey={{ color: '#112233', drawn: false }}
          onPress={() => {}}
          testID="k"
        />
      );
      const hollow = styleOf(hidden.getByTestId('k-key'));
      expect(hollow.backgroundColor).toBe('transparent');
      expect(hollow.borderColor).toBe('#112233');
    });

    it('draws a dashed key as three bars, so it reads apart from a solid one', async () => {
      const { getByTestId, queryByTestId } = await render(
        <ToggleButton
          label="Removed"
          lineKey={{ color: '#112233', drawn: true, dashed: true }}
          onPress={() => {}}
          testID="k"
        />
      );
      expect(getByTestId('k-key').props.children).toHaveLength(3);
      expect(queryByTestId('k-mark')).toBeNull();
    });

    it('reports a drawn layer as a checked switch and dims it when hidden', async () => {
      const onPress = jest.fn();
      const { getByTestId, rerender } = await render(
        <ToggleButton
          label="Current"
          lineKey={{ color: '#112233', drawn: true }}
          onPress={onPress}
          testID="k"
        />
      );
      expect(getByTestId('k').props.accessibilityRole).toBe('switch');
      expect(getByTestId('k').props.accessibilityState).toMatchObject({ checked: true });
      await fireEvent.press(getByTestId('k'));
      expect(onPress).toHaveBeenCalledTimes(1);

      await rerender(
        <ToggleButton
          label="Current"
          lineKey={{ color: '#112233', drawn: false }}
          onPress={onPress}
          testID="k"
        />
      );
      expect(getByTestId('k').props.accessibilityState).toMatchObject({ checked: false });
      expect(styleOf(getByTestId('k')).opacity).toBe(opacity.dim);
    });

    it('is a plain text entry with no press when it only keys a line', async () => {
      const { getByTestId } = await render(
        <ToggleButton label="Area" lineKey={{ color: '#112233', drawn: true }} testID="k" />
      );
      expect(getByTestId('k').props.accessibilityRole).toBe('text');
      expect(getByTestId('k').props.accessibilityState?.checked).toBeUndefined();
    });
  });

  describe('ToggleButtonRow sized to its labels', () => {
    vaultIt('marks exactly the chosen option selected', async () => {
      const { getByTestId } = await render(
        <ToggleButtonRow layout="hug" options={OPTIONS} value="b" onValueChange={() => {}} />
      );

      expect(getByTestId('chip-a').props.accessibilityState.selected).toBe(false);
      expect(getByTestId('chip-b').props.accessibilityState.selected).toBe(true);
      expect(getByTestId('chip-a').props.accessibilityRole).toBe('button');
    });

    it('reports the value of the pressed chip', async () => {
      const onValueChange = jest.fn();
      const { getByTestId } = await render(
        <ToggleButtonRow layout="hug" options={OPTIONS} value="a" onValueChange={onValueChange} />
      );

      await fireEvent.press(getByTestId('chip-b'));

      expect(onValueChange).toHaveBeenCalledWith('b');
    });

    vaultIt('draws a chip, not a bordered button', async () => {
      const { getByTestId } = await render(
        <ToggleButtonRow layout="hug" options={OPTIONS} value="a" onValueChange={() => {}} />
      );

      const selected = StyleSheet.flatten(getByTestId('chip-a').props.style);
      const unselected = StyleSheet.flatten(getByTestId('chip-b').props.style);

      expect(unselected.borderColor).toBe('transparent');
      expect(selected.borderColor).not.toBe(colors.controlBoundary);
      expect(unselected.backgroundColor).toBe(colors.fillNeutral);
    });

    vaultIt(
      'keys an option that stands for a series by its mark, on the standard selected fill',
      async () => {
        const { getByTestId } = await render(
          <ToggleButtonRow
            layout="hug"
            options={[
              { value: 'a', label: 'Alpha', mark: '#2E8B57', testID: 'chip-a' },
              { value: 'b', label: 'Beta', mark: '#8B2E5A', testID: 'chip-b' },
            ]}
            value="a"
            onValueChange={() => {}}
          />
        );

        expect(StyleSheet.flatten(getByTestId('chip-a-mark').props.style).backgroundColor).toBe(
          '#2E8B57'
        );
        expect(StyleSheet.flatten(getByTestId('chip-b-mark').props.style).backgroundColor).toBe(
          '#8B2E5A'
        );
        expect(StyleSheet.flatten(getByTestId('chip-a').props.style).backgroundColor).toBe(
          colors.controlOn
        );
      }
    );

    vaultIt('draws a selected option in its accent pair', async () => {
      const { getByTestId } = await render(
        <ToggleButtonRow
          layout="hug"
          options={[
            {
              value: 'a',
              label: 'Alpha',
              accent: { fill: '#123456', ink: '#FFFFFF' },
              testID: 'a',
            },
            { value: 'b', label: 'Beta', testID: 'b' },
          ]}
          value="a"
          onValueChange={() => {}}
        />
      );

      expect(StyleSheet.flatten(getByTestId('a').props.style).backgroundColor).toBe('#123456');
    });

    vaultIt(
      'wraps every chip sized to its label onto another line, so none runs past the edge',
      async () => {
        const screen = await render(
          <ToggleButtonRow
            layout="hug"
            testID="chip-row"
            options={LONG_OPTIONS}
            value="one"
            onValueChange={() => {}}
          />
        );

        expect(screen.UNSAFE_queryByType(ScrollView)).toBeNull();
        const row = StyleSheet.flatten(screen.getByTestId('chip-row').props.style);
        expect(row.flexDirection).toBe('row');
        expect(row.flexWrap).toBe('wrap');
        expect(row.columnGap ?? row.gap).toBe(spacing.sm);
        expect(row.rowGap ?? row.gap).toBe(spacing.sm);
        for (const option of LONG_OPTIONS) {
          const chip = StyleSheet.flatten(screen.getByTestId(option.testID).props.style);
          expect(chip.flex).toBeUndefined();
          expect(chip.flexBasis).toBeUndefined();
          // A chip longer than the whole row shrinks to it, where its label fits, rather than overflowing.
          expect(chip.flexShrink).toBe(1);
        }
      }
    );

    vaultIt(
      'keeps a row narrower than its parent centred where the caller centres it',
      async () => {
        const screen = await render(
          <ToggleButtonRow
            layout="hug"
            testID="chip-row"
            options={OPTIONS}
            value="a"
            onValueChange={() => {}}
            style={{ alignSelf: 'center' }}
          />
        );

        const row = StyleSheet.flatten(screen.getByTestId('chip-row').props.style);
        expect(row.alignSelf).toBe('center');
        // Wrapped lines sit under one another centred, as the single line does.
        expect(row.justifyContent).toBe('center');
      }
    );

    vaultIt('keeps the equal-width layout as the default, with no scroller', async () => {
      const screen = await render(
        <ToggleButtonRow options={OPTIONS} value="a" onValueChange={() => {}} />
      );

      expect(screen.UNSAFE_queryByType(ScrollView)).toBeNull();
      expect(StyleSheet.flatten(screen.getByTestId('chip-a').props.style).flex).toBe(1);
    });
  });

  describe('the secondary button edge', () => {
    vaultIt.each([
      ['light', false, [colors.surface, colors.surfacePage, colors.surfaceInput]],
      [
        'dark',
        true,
        [
          darkColors.surface,
          darkColors.surfaceRaised,
          darkColors.surfacePage,
          darkColors.surfaceInput,
        ],
      ],
    ] as const)('is a one-point stroke holding 3:1 in the %s theme', (_, isDark, grounds) => {
      const skin = paint('secondary', isDark);

      expect(skin.borderWidth).toBe(stroke.one);
      for (const ground of grounds) {
        const ratio = contrastRatio(skin.borderColor, ground);
        expect(`${ground} ${ratio.toFixed(2)}`).toBe(
          `${ground} ${Math.max(ratio, MARK).toFixed(2)}`
        );
      }
    });
  });
});

vaultDescribe('Button', () => {
  beforeAll(() => {
    useVariant('@/shared/ui/haptics', 1);
    useVariant('@/shared/app', 1);
    useVariant('@/shared/ui/buttonShapes', 1);
    useVariant('@/shared/app/useTheme', 1);
    useVariant('react-native/Libraries/Utilities/Platform', 1);
    useVariant('expo-haptics', 1);
  });

  describe('Button', () => {
    beforeAll(() => {
      useVariant('@/shared/app/useTheme', 1);
      useVariant('react-native/Libraries/Utilities/Platform', 1);
      useVariant('expo-haptics', 1);
    });

    /**
     * Scenario: the shared controls were drawn at the full platform tap-target
     * height, so a filter row of chips and range buttons read tall and boxy, and
     * each selector drew its own shape.
     *
     * Expected behaviour: each control is drawn at its rung of `controlHeight`,
     * below the platform minimum, and reaches `layout.minTapTarget` through hit
     * slop. Every selector, the feed's sport chips and range presets and the
     * section page's chips alike, draws the one chip.
     */

    /** What makes two selectors look like one control. */

    describe('compact controls', () => {
      beforeAll(async () => {
        await initialiseI18n('en-AU');
      });

      it('draws Button at its rung and reaches the minimum through slop, at either size', async () => {
        for (const [size, rung] of [
          ['sm', controlHeight.buttonSm],
          ['md', controlHeight.button],
        ] as const) {
          await render(
            <Button label="Save" size={size} onPress={() => {}} testID={`button-${size}`} />
          );
          const node = screen.getByTestId(`button-${size}`);

          expect(drawnHeight(node)).toBe(rung);
          expect(drawnHeight(node)).toBeLessThan(layoutButton.minTapTarget);
          expect(reachHeightButton(node)).toBeGreaterThanOrEqual(layoutButton.minTapTarget);
        }
      });

      it('draws ToggleButton as a chip and reaches the minimum through slop', async () => {
        await render(<ToggleButton label="Distance" onPress={() => {}} testID="toggle" />);
        const node = screen.getByTestId('toggle');

        expect(drawnHeight(node)).toBe(controlHeight.chip);
        expect(reachHeightButton(node)).toBeGreaterThanOrEqual(layoutButton.minTapTarget);
      });

      it('draws IconButton in the button square and reaches the minimum on both axes', async () => {
        await render(
          <IconButton accessibilityLabel="Refresh" onPress={() => {}} testID="icon">
            <Text>r</Text>
          </IconButton>
        );
        const node = screen.getByTestId('icon');

        expect(drawnHeight(node)).toBe(controlHeight.button);
        expect(drawnWidth(node)).toBe(controlHeight.button);
        expect(reachHeightButton(node)).toBeGreaterThanOrEqual(layoutButton.minTapTarget);
        expect(reachWidth(node)).toBeGreaterThanOrEqual(layoutButton.minTapTarget);
      });

      it('draws each option of a label-sized chip row as a chip that reaches the minimum', async () => {
        await render(
          <ToggleButtonRow
            layout="hug"
            options={[
              { value: 'a', label: 'Alpha', testID: 'option-a' },
              { value: 'b', label: 'Beta', testID: 'option-b' },
            ]}
            value="a"
            onValueChange={() => {}}
          />
        );

        for (const id of ['option-a', 'option-b']) {
          const node = screen.getByTestId(id);
          expect(drawnHeight(node)).toBe(controlHeight.chip);
          expect(reachHeightButton(node)).toBeGreaterThanOrEqual(layoutButton.minTapTarget);
        }
      });

      it('draws the feed range preset as the same chip as the sport chips beside it', async () => {
        const sportRow = await render(
          <FeedFilterChips selected={new Set()} onSelect={jest.fn()} />
        );
        const rangeRow = await render(
          <FeedRangePresets selectedRange="last90Days" onSelectRange={jest.fn()} />
        );
        const sport = sportRow.getByTestId('home-filter-ride');
        const range = rangeRow.getByTestId('home-range-last90Days');

        expect(chipShape(range)).toEqual(chipShape(sport));
        expect(drawnHeight(range)).toBe(controlHeight.chip);
        for (const node of [sport, range]) {
          expect(reachHeightButton(node)).toBeGreaterThanOrEqual(layoutButton.minTapTarget);
        }
      });

      it('draws the section page chip and the feed chip as one selector', async () => {
        const section = await render(
          <ToggleButtonRow
            layout="hug"
            options={[{ value: 'a', label: 'Alpha', testID: 'option-a' }]}
            value="a"
            onValueChange={() => {}}
          />
        );
        const feed = await render(<FeedFilterChips selected={new Set()} onSelect={jest.fn()} />);

        expect(chipShape(section.getByTestId('option-a'))).toEqual(
          chipShape(feed.getByTestId('home-filter-run'))
        );
      });
    });

    describe('focusRing', () => {
      /**
       * Scenario: on Android or iOS a keyboard or switch-access user moves focus
       * onto a shared control.
       *
       * Expected behaviour: the control draws the 2 pt `focusRing` outline outside
       * its box while it holds focus, takes it off on blur and draws it again on the
       * next focus. The ring is drawn on both platforms, since an outline of ours
       * meets 3:1 whatever the system adds.
       */

      describe('focusRing', () => {
        it('is the 2 pt focus-ring outline when focused on Android and iOS, in both themes', () => {
          expect(focusRing(true, false, 'android')).toEqual(ring(colors.focusRing));
          expect(focusRing(true, true, 'android')).toEqual(ring(darkColors.focusRing));
          expect(focusRing(true, false, 'ios')).toEqual(ring(colors.focusRing));
          expect(focusRing(true, true, 'ios')).toEqual(ring(darkColors.focusRing));
        });

        it('is nothing when not focused', () => {
          expect(focusRing(false, false, 'android')).toBeNull();
          expect(focusRing(false, true, 'android')).toBeNull();
          expect(focusRing(false, false, 'ios')).toBeNull();
          expect(focusRing(false, true, 'ios')).toBeNull();
        });
      });

      describe.each(controls)('%s on Android keyboard focus', (_name, draw) => {
        it('draws the ring on focus, takes it off on blur and draws it again', () => {
          render(draw());
          const target = screen.getByTestId('target');
          expect(outlineOf(target)).toBeUndefined();

          fireEvent(target, 'focus');
          expect(outlineOf(screen.getByTestId('target'))).toBe(colors.focusRing);

          fireEvent(screen.getByTestId('target'), 'blur');
          expect(outlineOf(screen.getByTestId('target'))).toBeUndefined();

          fireEvent(screen.getByTestId('target'), 'focus');
          expect(outlineOf(screen.getByTestId('target'))).toBe(colors.focusRing);
        });
      });
    });
  });

  describe('brightFillInk', () => {
    beforeAll(() => {
      useVariant('@/shared/app/useTheme', 0);
      useVariant('react-native/Libraries/Utilities/Platform', 0);
      useVariant('expo-haptics', 0);
    });

    /**
     * Scenario: the ink on a filled primary control turns white. Dark ink on the
     * primary fill also sat on the gold PR badges, the success and warning fills,
     * the light section hues and the dark destructive red, where white
     * reads between 2.1:1 and 3:1.
     *
     * Expected behaviour: every filled pair that is not the primary one names its
     * own ink and keeps 4.5:1 in both themes, whatever the primary ink is. A bright
     * fill (gold, success, warning, a light section hue) takes `textOnBright`; the
     * destructive red is the deep `dangerFill` with white in both themes.
     */

    describe('bright fills take the bright-fill ink', () => {
      it.each(THEMES)(
        'clears 4.5:1 on gold, success and warning in the %s theme',
        (_, __, palette) => {
          for (const ground of ['achievement', 'successFill', 'warningFill'] as const) {
            expectReadable(ground, colors.textOnBright, palette[ground]);
          }
        }
      );

      it.each(THEMES)(
        'draws the record and positive badges readable in the %s theme',
        (_, isDark) => {
          for (const tone of ['record', 'positive'] as const) {
            const { fill, ink } = badgePaint(tone, isDark);
            expectReadable(tone, ink, fill);
          }
        }
      );

      it('draws the hide and restore swipe actions readable', () => {
        expectReadable('hide', swipeAction.hide.text, swipeAction.hide.bg);
        expectReadable('restore', swipeAction.restore.text, swipeAction.restore.bg);
      });

      it('numbers every dark-ink section slot readable on its hue', () => {
        sectionPalette.forEach((hue, slot) => {
          if (sectionPaletteInk[slot] !== 'dark') return;
          expectReadable(`slot ${slot}`, sectionNumberInk(slot), hue);
        });
      });

      it('keeps the paper containers readable', () => {
        for (const scheme of [md3LightScheme, md3DarkScheme]) {
          expectReadable('primaryContainer', scheme.onPrimaryContainer, scheme.primaryContainer);
        }
      });
    });

    describe('the destructive fill', () => {
      it.each(THEMES)('is the deep red with white ink in the %s theme', (_, isDark, palette) => {
        const { backgroundColor, color } = paint('destructive', isDark);

        expect({ backgroundColor, color }).toEqual({
          backgroundColor: palette.dangerFill,
          color: colors.textOnFill,
        });
        expectReadable('destructive', color, backgroundColor);
      });

      it('carries the same red under the swipe-to-delete action', () => {
        expectReadable('destructive', swipeAction.destructive.text, swipeAction.destructive.bg);
        expect(swipeAction.destructive.bg).toBe(colors.dangerFill);
      });
    });
  });
});
