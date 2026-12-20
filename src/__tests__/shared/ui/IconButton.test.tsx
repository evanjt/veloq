/**
 * Scenario: icon-only actions were hand-rolled with a glyph-sized press target and no name.
 *
 * Expected behaviour: `IconButton` reaches the platform tap-target minimum, its drawn square
 * plus hit slop, whatever the glyph size, carries its label to the accessibility tree, and refuses a press
 * while disabled. A toggle that is on fills the control on blue under a white glyph and says so to a
 * screen reader, and an idle glyph takes the secondary icon ink without the caller choosing it. With
 * `round` it draws a full circle of the given diameter on the given ground under a white glyph.
 */

import React from 'react';
import { Text } from 'react-native';
import { fireEvent, render } from '@testing-library/react-native';

import { MaterialCommunityIcons } from '@expo/vector-icons';

import { IconButton, iconButtonSkin } from '@/shared/ui/IconButton';
import * as PressTargetModule from '@/shared/ui/PressTarget';
import { colors, darkColors, layout } from '@/theme';
import { contrastRatio } from '@/__tests__/__shared__/contrast';

jest.mock('@/shared/app', () => ({
  useTheme: () => ({ isDark: false }),
}));

function flatten(style: unknown): Record<string, number | string> {
  return Object.assign({}, ...[style].flat(Infinity).filter(Boolean)) as Record<
    string,
    number | string
  >;
}

describe('IconButton', () => {
  vaultIt('reaches the tap-target minimum square around a small glyph', async () => {
    const { getByTestId } = await render(
      <IconButton accessibilityLabel="Rename" onPress={() => {}} testID="i">
        <Text>x</Text>
      </IconButton>
    );
    const node = getByTestId('i');
    const style = flatten(node.props.style);
    const slop = node.props.hitSlop;
    expect(Number(style.minWidth) + slop.left + slop.right).toBeGreaterThanOrEqual(
      layout.minTapTarget
    );
    expect(Number(style.minHeight) + slop.top + slop.bottom).toBeGreaterThanOrEqual(
      layout.minTapTarget
    );
  });

  vaultIt('reaches the accessibility tree as a named button', async () => {
    const { getByRole } = await render(
      <IconButton accessibilityLabel="Rename" onPress={() => {}}>
        <Text>x</Text>
      </IconButton>
    );
    expect(getByRole('button', { name: 'Rename' })).toBeTruthy();
  });

  it('presses, and refuses a press while disabled', async () => {
    const onPress = jest.fn();
    const { getByTestId, rerender } = await render(
      <IconButton accessibilityLabel="Back" onPress={onPress} testID="i">
        <Text>x</Text>
      </IconButton>
    );
    await fireEvent.press(getByTestId('i'));
    expect(onPress).toHaveBeenCalledTimes(1);

    await rerender(
      <IconButton accessibilityLabel="Back" onPress={onPress} disabled testID="i">
        <Text>x</Text>
      </IconButton>
    );
    await fireEvent.press(getByTestId('i'));
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  vaultIt('takes the Button variant ground', async () => {
    const { getByTestId } = await render(
      <IconButton accessibilityLabel="Go" variant="primary" onPress={() => {}} testID="i">
        <Text>x</Text>
      </IconButton>
    );
    expect(flatten(getByTestId('i').props.style).backgroundColor).toBe(colors.actionPrimary);
  });
});

describe('iconButtonSkin', () => {
  vaultIt.each([
    ['light', false, colors],
    ['dark', true, darkColors],
  ] as const)(
    'fills a selected toggle with the on state under white in %s',
    (_, isDark, palette) => {
      for (const variant of ['ghost', 'secondary', 'primary'] as const) {
        const skin = iconButtonSkin({ variant, selected: true, isDark });
        expect(skin.backgroundColor).toBe(palette.controlOn);
        expect(skin.glyph).toBe(colors.textOnFill);
        expect(contrastRatio(skin.glyph, skin.backgroundColor)).toBeGreaterThanOrEqual(4.5);
      }
    }
  );

  vaultIt.each([
    ['light', false, colors],
    ['dark', true, darkColors],
  ] as const)(
    'draws an unselected toggle on the secondary ground with the secondary icon ink in %s',
    (_, isDark, palette) => {
      const skin = iconButtonSkin({ variant: 'secondary', selected: false, isDark });
      expect(skin.backgroundColor).toBe(palette.surface);
      expect(skin.glyph).toBe(palette.iconSecondary);
      expect(iconButtonSkin({ variant: 'ghost', isDark }).glyph).toBe(palette.iconSecondary);
    }
  );

  vaultIt('keeps white on the filled variants', () => {
    expect(iconButtonSkin({ variant: 'primary', isDark: false }).glyph).toBe(colors.textOnFill);
    expect(iconButtonSkin({ variant: 'destructive', isDark: true }).glyph).toBe(colors.textOnFill);
  });
});

describe('IconButton selected', () => {
  vaultIt('reports the selected state and draws the on ground with a white glyph', async () => {
    const { getByTestId, UNSAFE_getByType } = await render(
      <IconButton accessibilityLabel="Terrain" variant="secondary" selected testID="i">
        <IconButton.Glyph name="terrain" />
      </IconButton>
    );
    const node = getByTestId('i');
    expect(node.props.accessibilityState).toMatchObject({ selected: true });
    expect(flatten(node.props.style).backgroundColor).toBe(colors.controlOn);
    expect(UNSAFE_getByType(MaterialCommunityIcons).props.color).toBe(colors.textOnFill);
  });

  vaultIt('reports unselected and gives the glyph the secondary icon ink', async () => {
    const { getByTestId, UNSAFE_getByType } = await render(
      <IconButton accessibilityLabel="Terrain" variant="secondary" selected={false} testID="i">
        <IconButton.Glyph name="terrain" />
      </IconButton>
    );
    expect(getByTestId('i').props.accessibilityState).toMatchObject({ selected: false });
    expect(UNSAFE_getByType(MaterialCommunityIcons).props.color).toBe(colors.iconSecondary);
  });

  vaultIt('leaves the selected state out of a plain action', async () => {
    const { getByTestId } = await render(
      <IconButton accessibilityLabel="Share" testID="i">
        <IconButton.Glyph name="share-variant" />
      </IconButton>
    );
    expect(getByTestId('i').props.accessibilityState.selected).toBeUndefined();
  });
});

describe('IconButton selected over a caller ground', () => {
  vaultIt('keeps the on fill when the caller paints its own ground', async () => {
    const { getByTestId } = await render(
      <IconButton
        accessibilityLabel="Terrain"
        variant="secondary"
        selected
        style={{ backgroundColor: darkColors.surfaceRaised }}
        testID="i"
      >
        <IconButton.Glyph name="terrain" />
      </IconButton>
    );
    expect(flatten(getByTestId('i').props.style).backgroundColor).toBe(colors.controlOn);
  });
});

describe('IconButton round form', () => {
  vaultIt('is a circle of the given diameter on the given ground', async () => {
    const { getByTestId } = await render(
      <IconButton accessibilityLabel="Start" round={60} ground="#c00000" testID="i">
        <Text>x</Text>
      </IconButton>
    );
    const style = flatten(getByTestId('i').props.style);
    expect(style.width).toBe(60);
    expect(style.height).toBe(60);
    expect(style.borderRadius).toBe(layout.borderRadiusFull);
    expect(style.backgroundColor).toBe('#c00000');
    expect(style.borderWidth).toBe(0);
  });

  vaultIt('presses, and refuses a press while disabled', async () => {
    const onPress = jest.fn();
    const { getByTestId, rerender } = await render(
      <IconButton
        accessibilityLabel="Start"
        round={60}
        ground="#c00000"
        onPress={onPress}
        testID="i"
      >
        <Text>x</Text>
      </IconButton>
    );
    await fireEvent.press(getByTestId('i'));
    expect(onPress).toHaveBeenCalledTimes(1);
    await rerender(
      <IconButton
        accessibilityLabel="Start"
        round={60}
        ground="#c00000"
        onPress={onPress}
        disabled
        testID="i"
      >
        <Text>x</Text>
      </IconButton>
    );
    await fireEvent.press(getByTestId('i'));
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  vaultIt('reads a white glyph ink on a given ground', async () => {
    let ink = '';
    function Probe() {
      ink = require('@/shared/ui/IconButton').useIconButtonInk();
      return null;
    }
    await render(
      <IconButton accessibilityLabel="Start" round={60} ground="#c00000">
        <Probe />
      </IconButton>
    );
    expect(ink).toBe(colors.textOnFill);
  });

  vaultIt('hands a ripple choice to its press target, drawing one by default', async () => {
    const seen: unknown[] = [];
    const spy = jest.spyOn(PressTargetModule, 'PressTarget').mockImplementation(((props: {
      ripple?: string;
    }) => {
      seen.push(props.ripple);
      return null;
    }) as never);
    try {
      await render(
        <IconButton accessibilityLabel="Jobs" ripple="none">
          <Text>x</Text>
        </IconButton>
      );
      await render(
        <IconButton accessibilityLabel="Other">
          <Text>x</Text>
        </IconButton>
      );
    } finally {
      spy.mockRestore();
    }
    expect(seen).toEqual(['none', 'under']);
  });
});
