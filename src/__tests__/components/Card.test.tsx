/**
 * Scenario: every container drew its own radius, shadow and dark ground.
 *
 * Expected behaviour: one `Card` with a flat and a raised variant, one radius
 * and one dark surface. A caller cannot redraw the container and the parent
 * stack owns the spacing.
 */

import React from 'react';
import { StyleSheet, Text } from 'react-native';
import { fireEvent, render } from '@testing-library/react-native';

import { Card, type CardProps } from '@/shared/ui/Card';
import { initialiseI18n } from '@/i18n';
import { CardHeader } from '@/shared/ui/CardHeader';
import {
  colors,
  colorWithOpacity,
  darkColors,
  layout,
  opacity,
  raised,
  shadows,
  spacing,
  stroke,
  themePalette,
  typography,
  verdictFill,
} from '@/theme';

let mockIsDark = false;
jest.mock('@/shared/app', () => ({
  useTheme: () => ({ isDark: mockIsDark }),
}));

const flat = (node: { props: { style?: unknown } }): Record<string, unknown> =>
  (StyleSheet.flatten(node.props.style as never) as Record<string, unknown>) ?? {};

afterEach(() => {
  mockIsDark = false;
});

describe('Card surface', () => {
  vaultIt('draws a flat card on the light surface with no shadow', async () => {
    const { getByTestId } = await render(
      <Card variant="flat" testID="c">
        <Text>x</Text>
      </Card>
    );
    const style = flat(getByTestId('c'));
    expect(style.backgroundColor).toBe(colors.surface);
    expect(style.borderRadius).toBe(layout.borderRadius);
    expect(style.shadowOpacity).toBeUndefined();
    expect(style.elevation).toBeUndefined();
  });

  vaultIt('gives a raised card the card shadow in light', async () => {
    const { getByTestId } = await render(
      <Card variant="raised" testID="c">
        <Text>x</Text>
      </Card>
    );
    expect(flat(getByTestId('c'))).toMatchObject(shadows.card);
  });

  vaultIt('puts both variants on the dark card surface', async () => {
    mockIsDark = true;
    for (const variant of ['flat', 'raised'] as const) {
      const { getByTestId } = await render(
        <Card variant={variant} testID={variant}>
          <Text>x</Text>
        </Card>
      );
      expect(flat(getByTestId(variant)).backgroundColor).toBe(darkColors.surfaceRaised);
    }
  });

  vaultIt('swaps the raised shadow for a border in dark', async () => {
    mockIsDark = true;
    const { getByTestId } = await render(
      <Card variant="raised" testID="c">
        <Text>x</Text>
      </Card>
    );
    const style = flat(getByTestId('c'));
    expect(style.borderWidth).toBe(1);
    expect(style.borderColor).toBe(darkColors.cardEdge);
    expect(style).toMatchObject(shadows.none);
  });

  vaultIt('draws a flat dark card with no border', async () => {
    mockIsDark = true;
    const { getByTestId } = await render(
      <Card variant="flat" testID="c">
        <Text>x</Text>
      </Card>
    );
    expect(flat(getByTestId('c')).borderWidth).toBeUndefined();
  });
});

describe('Card padding and clipping', () => {
  vaultIt('pads by default and clips on an inner view when padding is none', async () => {
    const padded = await render(
      <Card variant="flat" testID="c">
        <Text testID="child">x</Text>
      </Card>
    );
    expect(flat(padded.getByTestId('c-body')).padding).toBe(spacing.md);

    const bare = await render(
      <Card variant="raised" padding="none" testID="b">
        <Text>x</Text>
      </Card>
    );
    const body = flat(bare.getByTestId('b-body'));
    expect(body.overflow).toBe('hidden');
    expect(body.padding).toBeUndefined();
    expect(flat(bare.getByTestId('b')).overflow).toBeUndefined();
  });
});

describe('Card layout style', () => {
  vaultIt('passes layout keys through and carries no margin of its own', async () => {
    const { getByTestId } = await render(
      <Card variant="flat" testID="c" style={{ alignSelf: 'flex-start' }}>
        <Text>x</Text>
      </Card>
    );
    const style = flat(getByTestId('c'));
    expect(style.alignSelf).toBe('flex-start');
    expect(style.margin).toBeUndefined();
    expect(style.marginTop).toBeUndefined();
    expect(style.marginBottom).toBeUndefined();
    expect(style.marginHorizontal).toBeUndefined();
  });
});

describe('Card press', () => {
  vaultIt('requires a role and label when pressable', () => {
    type PressableCardProps = Extract<CardProps, { onPress: () => void }>;
    const roleRequired: object extends Pick<PressableCardProps, 'accessibilityRole'>
      ? false
      : true = true;
    const labelRequired: object extends Pick<PressableCardProps, 'accessibilityLabel'>
      ? false
      : true = true;
    expect(roleRequired).toBe(true);
    expect(labelRequired).toBe(true);
  });

  it('is a button that fires the handler when given onPress', async () => {
    const onPress = jest.fn();
    const { getByRole } = await render(
      <Card variant="flat" onPress={onPress} accessibilityRole="button" accessibilityLabel="Open">
        <Text>x</Text>
      </Card>
    );
    await fireEvent.press(getByRole('button'));
    expect(onPress).toHaveBeenCalledTimes(1);
  });
});

describe('Card title', () => {
  vaultIt('names the card with a header in the card title role', () => {
    const { getByRole } = render(
      <Card variant="flat" title="Weekly load">
        <Text>x</Text>
      </Card>
    );
    const style = flat(getByRole('header', { name: 'Weekly load' }));
    expect(style.fontSize).toBe(typography.cardTitle.fontSize);
    expect(style.fontWeight).toBe(typography.cardTitle.fontWeight);
    expect(style.lineHeight).toBe(typography.cardTitle.lineHeight);
    expect(style.color).toBe(colors.textPrimary);
    expect(style.textTransform).toBeUndefined();
  });

  vaultIt('draws the title in the dark primary text colour in dark', () => {
    mockIsDark = true;
    const { getByRole } = render(
      <Card variant="raised" title="Weekly load">
        <Text>x</Text>
      </Card>
    );
    expect(flat(getByRole('header', { name: 'Weekly load' })).color).toBe(darkColors.textPrimary);
  });

  vaultIt('puts the accessory beside the title and the title before the content', () => {
    const { getByRole, getByTestId, toJSON } = render(
      <Card
        variant="flat"
        testID="c"
        title="Weekly load"
        titleAccessory={<Text testID="picker">Week</Text>}
      >
        <Text testID="content">x</Text>
      </Card>
    );
    const header = getByTestId('c-header');
    expect(header).toContainElement(getByRole('header', { name: 'Weekly load' }));
    expect(header).toContainElement(getByTestId('picker'));
    const order = JSON.stringify(toJSON());
    expect(order.indexOf('Weekly load')).toBeLessThan(order.indexOf('"content"'));
  });

  vaultIt('draws no header when the card has no title', () => {
    const { queryByRole } = render(
      <Card variant="flat">
        <Text>x</Text>
      </Card>
    );
    expect(queryByRole('header')).toBeNull();
  });
});

describe('CardHeader', () => {
  beforeAll(async () => {
    await initialiseI18n();
  });

  vaultIt('heads a card a feature draws itself, with the same role and a caption under it', () => {
    const { getByRole, getByTestId } = render(
      <CardHeader title="Activity calendar" subtitle="Jan to Dec" testID="h" />
    );
    const title = flat(getByRole('header', { name: 'Activity calendar' }));
    expect(title.fontSize).toBe(typography.cardTitle.fontSize);
    expect(title.fontWeight).toBe(typography.cardTitle.fontWeight);
    expect(title.color).toBe(colors.textPrimary);
    expect(getByTestId('h-subtitle')).toHaveTextContent('Jan to Dec');
    expect(flat(getByTestId('h-subtitle')).color).toBe(colors.textSecondary);
  });

  vaultIt('reads title, value and direction as one label', () => {
    const { getByRole, getByTestId } = render(
      <CardHeader title="eFTP" value="262 W" trend={{ direction: 'up' }} testID="h" />
    );
    expect(getByRole('header', { name: 'eFTP, 262 W, rising' })).toBeTruthy();
    expect(getByTestId('h-value', { includeHiddenElements: true })).toHaveTextContent('262 W');
  });

  vaultIt('keeps a pressable value at the tap-target minimum, read once on the button', () => {
    const onValuePress = jest.fn();
    const { getByRole } = render(
      <CardHeader
        title="Threshold pace"
        value="4:12 /km"
        trend={{ direction: 'down' }}
        onValuePress={onValuePress}
      />
    );
    expect(getByRole('header', { name: 'Threshold pace' })).toBeTruthy();
    const button = getByRole('button', { name: '4:12 /km, falling' });
    expect(flat(button).minHeight).toBeGreaterThanOrEqual(layout.minTapTarget);
    expect(flat(button).minWidth).toBeGreaterThanOrEqual(layout.minTapTarget);
    fireEvent.press(button);
    expect(onValuePress).toHaveBeenCalledTimes(1);
  });
});

describe('Card tinted and outline variants', () => {
  it('draws a tinted card as a wash over the page, with no shadow', async () => {
    const { getByTestId } = await render(
      <Card variant="tinted" testID="c">
        <Text>x</Text>
      </Card>
    );
    const style = flat(getByTestId('c'));
    expect(style.backgroundColor).toBe(opacity.overlay.subtle);
    expect(style.borderRadius).toBe(layout.borderRadius);
    expect(style.shadowOpacity).toBeUndefined();
    expect(style.elevation).toBeUndefined();
  });

  it('draws the tinted wash in white over the dark page', async () => {
    mockIsDark = true;
    const { getByTestId } = await render(
      <Card variant="tinted" testID="c">
        <Text>x</Text>
      </Card>
    );
    expect(flat(getByTestId('c')).backgroundColor).toBe(opacity.overlayDark.light);
  });

  it('draws an outline card on the surface with a hairline border and no shadow', async () => {
    const { getByTestId } = await render(
      <Card variant="outline" testID="c">
        <Text>x</Text>
      </Card>
    );
    const style = flat(getByTestId('c'));
    expect(style.backgroundColor).toBe(colors.surface);
    expect(style.borderColor).toBe(colors.border);
    expect(style.borderWidth).toBe(stroke.hairline);
    expect(style.shadowOpacity).toBeUndefined();
  });

  it('takes the dark border on an outline card in dark', async () => {
    mockIsDark = true;
    const { getByTestId } = await render(
      <Card variant="outline" testID="c">
        <Text>x</Text>
      </Card>
    );
    const style = flat(getByTestId('c'));
    expect(style.backgroundColor).toBe(darkColors.surface);
    expect(style.borderColor).toBe(darkColors.border);
  });
});

describe('Card floating form', () => {
  vaultIt('draws the raised ground with the modal elevation', async () => {
    const { getByTestId } = await render(
      <Card variant="floating" elevation="modal" testID="c">
        <Text>x</Text>
      </Card>
    );
    const style = flat(getByTestId('c'));
    expect(style.backgroundColor).toBe(themePalette(false).surfaceRaised);
    expect(style).toMatchObject(raised('modal', false));
  });

  vaultIt('takes the map overlay elevation by default, in dark too', async () => {
    mockIsDark = true;
    const { getByTestId } = await render(
      <Card variant="floating" testID="c">
        <Text>x</Text>
      </Card>
    );
    const style = flat(getByTestId('c'));
    expect(style.backgroundColor).toBe(darkColors.surfaceRaised);
    expect(style).toMatchObject(raised('mapOverlay', true));
  });

  vaultIt('passes pointer handling to the container', async () => {
    const { getByTestId } = await render(
      <Card variant="floating" pointerEvents="none" testID="c">
        <Text>x</Text>
      </Card>
    );
    expect(getByTestId('c').props.pointerEvents).toBe('none');
  });
});

describe('Card tones', () => {
  vaultIt('draws the mark border and wash when highlighted', async () => {
    const { getByTestId } = await render(
      <Card variant="flat" highlighted testID="c">
        <Text>x</Text>
      </Card>
    );
    const style = flat(getByTestId('c'));
    expect(style.borderWidth).toBe(stroke.two);
    expect(style.borderColor).toBe(colors.markCyan);
    expect(style.backgroundColor).toBe(colorWithOpacity(colors.markCyan, opacity.tint2));
  });

  vaultIt('reserves the border without drawing it when highlighting is off', async () => {
    const { getByTestId } = await render(
      <Card variant="flat" highlighted={false} testID="c">
        <Text>x</Text>
      </Card>
    );
    const style = flat(getByTestId('c'));
    expect(style.borderWidth).toBe(stroke.two);
    expect(style.borderColor).toBe('transparent');
    expect(style.backgroundColor).toBe(colors.surface);
  });

  vaultIt('replaces the wash with a verdict fill, and leaves neutral alone', async () => {
    const good = await render(
      <Card variant="tinted" verdict="positive" testID="g">
        <Text>x</Text>
      </Card>
    );
    expect(flat(good.getByTestId('g')).backgroundColor).toBe(verdictFill('positive', false));
    const neutral = await render(
      <Card variant="tinted" verdict="neutral" testID="n">
        <Text>x</Text>
      </Card>
    );
    expect(flat(neutral.getByTestId('n')).backgroundColor).toBe(opacity.overlay.subtle);
  });
});
