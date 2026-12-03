/**
 * A run of blocks in a row or a column, spaced on the spacing ladder.
 *
 * The gap and padding take a rung's name, never a number, so a row of icon and label sits the
 * same distance apart on every screen and a gap off the ladder does not type-check.
 */

import React from 'react';
import { View, type StyleProp, type ViewProps, type ViewStyle } from 'react-native';

import { spacing } from '@/theme';

export type SpaceName = keyof typeof spacing;

type Align = 'start' | 'center' | 'end' | 'stretch' | 'baseline';
type Justify = 'start' | 'center' | 'end' | 'between' | 'around';

export interface StackLayout {
  /** Lays the children out side by side. A column otherwise. */
  row?: boolean | undefined;
  align?: Align | undefined;
  justify?: Justify | undefined;
  gap?: SpaceName | undefined;
  padding?: SpaceName | undefined;
  paddingH?: SpaceName | undefined;
  paddingV?: SpaceName | undefined;
  wrap?: boolean | undefined;
  /** Takes the free space of its parent. */
  fill?: boolean | undefined;
}

const ALIGN = {
  start: 'flex-start',
  center: 'center',
  end: 'flex-end',
  stretch: 'stretch',
  baseline: 'baseline',
} as const;

const JUSTIFY = {
  start: 'flex-start',
  center: 'center',
  end: 'flex-end',
  between: 'space-between',
  around: 'space-around',
} as const;

/** The style a layout resolves to. A row centres its children across by default. */
export function stackStyle({
  row,
  align,
  justify,
  gap,
  padding,
  paddingH,
  paddingV,
  wrap,
  fill,
}: StackLayout): ViewStyle {
  const across = align ?? (row ? 'center' : undefined);
  return {
    ...(row && { flexDirection: 'row' }),
    ...(across !== undefined && { alignItems: ALIGN[across] }),
    ...(justify !== undefined && { justifyContent: JUSTIFY[justify] }),
    ...(gap !== undefined && { gap: spacing[gap] }),
    ...(padding !== undefined && { padding: spacing[padding] }),
    ...(paddingH !== undefined && { paddingHorizontal: spacing[paddingH] }),
    ...(paddingV !== undefined && { paddingVertical: spacing[paddingV] }),
    ...(wrap && { flexWrap: 'wrap' }),
    ...(fill && { flex: 1 }),
  };
}

type StackProps = Omit<ViewProps, 'style'> &
  StackLayout & {
    style?: StyleProp<ViewStyle>;
  };

export function Stack({
  row,
  align,
  justify,
  gap,
  padding,
  paddingH,
  paddingV,
  wrap,
  fill,
  style,
  ...props
}: StackProps) {
  const own = stackStyle({ row, align, justify, gap, padding, paddingH, paddingV, wrap, fill });
  return <View {...props} style={[own, style]} />;
}
