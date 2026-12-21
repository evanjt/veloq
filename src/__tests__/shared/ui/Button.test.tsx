import { fireEvent, render } from '@testing-library/react-native';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { Button, ToggleButton, ToggleButtonRow, paint } from '@/shared/ui/Button';
import { colors, darkColors, iconSize, opacity, spacing, stroke } from '@/theme';
import { settleVariants, useVariant } from '@/__tests__/__shared__/moduleVariants';
import { contrastRatio } from '@/__tests__/__shared__/contrast';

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

function flatten(style: unknown): Record<string, number | string> {
  return Object.assign({}, ...[style].flat(Infinity).filter(Boolean)) as Record<
    string,
    number | string
  >;
}

function styleOf(node: { props: { style?: unknown } }) {
  return flatten(node.props.style);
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

    it('fires once when it is neither', async () => {
      const onPress = jest.fn();
      const { getByTestId } = await render(<Button label="x" onPress={onPress} testID="b" />);

      await fireEvent.press(getByTestId('b'));

      expect(onPress).toHaveBeenCalledTimes(1);
    });
  });

  describe('ToggleButton', () => {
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
    it('reports the value of the pressed chip', async () => {
      const onValueChange = jest.fn();
      const { getByTestId } = await render(
        <ToggleButtonRow layout="hug" options={OPTIONS} value="a" onValueChange={onValueChange} />
      );

      await fireEvent.press(getByTestId('chip-b'));

      expect(onValueChange).toHaveBeenCalledWith('b');
    });
  });
});
