/**
 * Scenario: screens spread a type role and set its colour by hand, write the same row layout and
 * page ground in their own style sheets, and pick light or dark ink from two different tables.
 *
 * Expected behaviour: the shared primitives draw each of these once. Text takes a role and a tone
 * and reads its ink from the active theme, a stack takes spacing rung names only, a surface takes
 * its lift from `raised`, and the screen views own the page ground.
 */

import React from 'react';
import { StyleSheet, Text, type StyleProp, type TextStyle, type ViewStyle } from 'react-native';
import { render } from '@testing-library/react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import * as sharedUi from '@/shared/ui';
import {
  DENSE_TEXT_SCALE,
  Divider,
  Dot,
  ScreenSafeAreaView,
  Stack,
  TEXT_TONES,
  Txt,
  dotDiameter,
  stackStyle,
  textTone,
} from '@/shared/ui';
import { colors, darkColors, layout, raised, spacing, stroke, surface, typography } from '@/theme';

let mockIsDark = false;

function flat(style: unknown): TextStyle & ViewStyle {
  return StyleSheet.flatten(style as StyleProp<TextStyle & ViewStyle>) ?? {};
}

jest.mock('@/shared/app', () => ({
  ...jest.requireActual('@/shared/app'),
  useTheme: () => ({ isDark: mockIsDark }),
}));

jest.mock('@/shared/app/TopSafeAreaContext', () => ({
  useScreenSafeAreaEdges: () => ['top', 'bottom', 'left', 'right'],
}));

const TONE_KEYS = {
  primary: 'textPrimary',
  secondary: 'textSecondary',
  tertiary: 'textTertiary',
  accent: 'actionLink',
  danger: 'errorText',
} as const;

beforeEach(() => {
  mockIsDark = false;
});

describe('Txt', () => {
  it.each(TEXT_TONES)('draws the %s tone in each theme’s own ink', (tone) => {
    expect(textTone(tone, false)).toBe(colors[TONE_KEYS[tone]]);
    expect(textTone(tone, true)).toBe(darkColors[TONE_KEYS[tone]]);
  });

  it('reads the ink from the active theme', async () => {
    mockIsDark = true;
    const view = await render(
      <Txt role="caption" tone="secondary">
        3 rides
      </Txt>
    );
    const style = flat(view.getByText('3 rides').props.style);
    expect(style.color).toBe(darkColors.textSecondary);
    expect(style.fontSize).toBe(typography.caption.fontSize);
  });

  it('keeps the role’s line height when dense, and caps the text size', async () => {
    const view = await render(
      <Txt role="bodyCompact" dense>
        42 km
      </Txt>
    );
    const text = view.getByText('42 km');
    expect(flat(text.props.style).lineHeight).toBe(typography.bodyCompact.lineHeight);
    expect(text.props.maxFontSizeMultiplier).toBe(DENSE_TEXT_SCALE);
  });

  it('leaves the system text size uncapped when not dense', async () => {
    const view = await render(<Txt>Notes</Txt>);
    expect(view.getByText('Notes').props.maxFontSizeMultiplier).toBeUndefined();
  });
});

describe('Stack', () => {
  it('resolves rung names to the spacing ladder and centres a row', () => {
    expect(stackStyle({ row: true, gap: 'sm', paddingH: 'md' })).toEqual({
      flexDirection: 'row',
      alignItems: 'center',
      gap: spacing.sm,
      paddingHorizontal: spacing.md,
    });
    expect(stackStyle({})).toEqual({});
  });

  it('refuses a gap off the ladder at the type level', () => {
    // @ts-expect-error a number is not a rung name
    const fromNumber = <Stack gap={10} />;
    // @ts-expect-error a name off the ladder
    const fromName = stackStyle({ gap: 'huge' });
    expect(fromNumber).toBeTruthy();
    expect(fromName).toBeTruthy();
  });
});

describe('surface', () => {
  it('takes a dark card’s edge from raised', () => {
    const edge = raised('card', true);
    const card = surface('card', true);
    expect(card.borderWidth).toBe(edge.borderWidth);
    expect(card.borderColor).toBe(edge.borderColor);
    expect(card.backgroundColor).toBe(darkColors.surfaceRaised);
  });

  it('draws a light card on the card ground with raised’s shadow and its transparent edge', () => {
    const card = surface('card', false);
    expect(card.backgroundColor).toBe(colors.surface);
    expect(card.borderRadius).toBe(layout.borderRadius);
    expect(card.borderWidth).toBe(raised('card', false).borderWidth);
    expect(card.borderColor).toBe(raised('card', false).borderColor);
    expect(card.shadowOpacity).toBe(raised('card', false).shadowOpacity);
  });

  it('puts the page on the page ground in both themes', () => {
    expect(surface('page', false).backgroundColor).toBe(colors.surfacePage);
    expect(surface('page', true).backgroundColor).toBe(darkColors.surfacePage);
  });
});

describe('the screen views', () => {
  it('fill on the theme’s page ground, and the caller’s style wins', async () => {
    mockIsDark = true;
    const view = await render(
      <ScreenSafeAreaView style={{ paddingTop: spacing.sm }}>
        <Text>body</Text>
      </ScreenSafeAreaView>
    );
    const style = flat(view.UNSAFE_getByType(SafeAreaView).props.style);
    expect(style).toMatchObject({
      flex: 1,
      backgroundColor: darkColors.surfacePage,
      paddingTop: spacing.sm,
    });
  });
});

describe('Divider and Dot', () => {
  it('draws a hairline in the border ink, inset to the content edge', async () => {
    mockIsDark = true;
    const view = await render(<Divider testID="rule" inset="edge" />);
    expect(flat(view.getByTestId('rule').props.style)).toMatchObject({
      height: stroke.hairline,
      backgroundColor: darkColors.border,
      marginLeft: spacing.md,
    });
  });

  it('insets a thumbnail rule past the edge padding, a 48px preview and the gap', async () => {
    const view = await render(<Divider testID="rule" inset="thumbnail" />);
    expect(flat(view.getByTestId('rule').props.style).marginLeft).toBe(72);
  });

  it('draws a series key at half a small icon by default', async () => {
    const view = await render(<Dot color={colors.textPrimary} testID="key" />);
    const style = flat(view.getByTestId('key').props.style);
    expect(style.width).toBe(dotDiameter('sm'));
    expect(style.height).toBe(dotDiameter('sm'));
  });

  it('exports one dot from the shared barrel', () => {
    expect(sharedUi).not.toHaveProperty('KeyDot');
  });

  it('sizes a dot from the icon ladder', async () => {
    const view = await render(<Dot color={colors.textPrimary} size="xs" testID="dot" />);
    expect(flat(view.getByTestId('dot').props.style).width).toBe(dotDiameter('xs'));
  });
});
