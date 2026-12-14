/**
 * Scenario: the Fitness sport toggle drew its own pills. It put a white label on
 * the sport hue (2.5:1 on run), showed selection as a tint and border in the
 * raw sport hue, and did not reach the platform tap minimum.
 *
 * Expected behaviour: it draws the shared sport chip. The selected label clears
 * 4.5:1 on its fill, every chip reaches `layout.minTapTarget` through slop, and
 * the selected chip is a solid fill against a translucent wash rather than a hue
 * change alone.
 */
import React from 'react';
import { StyleSheet, Text } from 'react-native';
import { render, screen } from '@testing-library/react-native';
import type { ReactTestInstance } from 'react-test-renderer';

import { SportToggleSelector } from '@/features/fitness/components/SportToggleSelector';
import { colors } from '@/theme';
import { layout } from '@/theme/layout';
import { contrastRatio } from '@/__tests__/__shared__/contrast';

jest.mock('react-i18next', () => require('@/__tests__/__shared__/i18nMock').keysOnly());
jest.mock('@/shared/app', () => ({
  ...jest.requireActual('@/shared/app'),
  useTheme: () => ({ isDark: false, colors: jest.requireActual('@/theme').colors }),
}));

type Slop = number | { top?: number; bottom?: number } | undefined;

function styleOf(node: ReactTestInstance): Record<string, unknown> {
  const style = node.props.style;
  const resolved =
    typeof style === 'function'
      ? (style as (s: { pressed: boolean }) => unknown)({ pressed: false })
      : style;
  return (StyleSheet.flatten(resolved as never) ?? {}) as Record<string, unknown>;
}

function reachHeight(node: ReactTestInstance): number {
  const style = styleOf(node);
  const drawn = Math.max(Number(style.height ?? 0), Number(style.minHeight ?? 0));
  const slop = node.props.hitSlop as Slop;
  const side = (key: 'top' | 'bottom') => (typeof slop === 'number' ? slop : (slop?.[key] ?? 0));
  return drawn + side('top') + side('bottom');
}

/** The colour of the first text the chip draws, which is its label. */
function labelInk(chip: ReactTestInstance): string {
  const label = chip.findAllByType(Text)[0];
  return styleOf(label).color as string;
}

const OPAQUE = /^#[0-9a-f]{6}$/i;

function expectSportChips(selectedId: string, unselectedIds: string[]) {
  const selected = screen.getByTestId(selectedId);
  const fill = styleOf(selected).backgroundColor as string;

  expect(fill).toMatch(OPAQUE);
  expect(contrastRatio(labelInk(selected), fill)).toBeGreaterThanOrEqual(4.5);
  expect(selected.props.accessibilityState).toEqual(expect.objectContaining({ selected: true }));

  for (const id of unselectedIds) {
    const chip = screen.getByTestId(id);
    expect(styleOf(chip).backgroundColor).toBe(colors.fillNeutral);
    expect(styleOf(chip).borderColor).toBe('transparent');
    expect(chip.props.accessibilityState).toEqual(expect.objectContaining({ selected: false }));
  }
  for (const id of [selectedId, ...unselectedIds]) {
    expect(reachHeight(screen.getByTestId(id))).toBeGreaterThanOrEqual(layout.minTapTarget);
  }
}

describe('sport selector chips', () => {
  it('draws the Fitness sport toggle as readable, reachable chips', async () => {
    const onChange = jest.fn();
    await render(<SportToggleSelector sportMode="Running" onSportModeChange={onChange} />);

    expectSportChips('fitness-sport-toggle-Running', [
      'fitness-sport-toggle-Cycling',
      'fitness-sport-toggle-Swimming',
    ]);
  });
});
