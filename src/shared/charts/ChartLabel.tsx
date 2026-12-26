/**
 * A tick, axis title, unit or legend label on a chart: the caption role in tabular figures, capped
 * at the dense text size because a plot cannot reflow around it. `strong` names what a lane or
 * mark is in the primary ink; the series colour never reaches text.
 */

import React from 'react';
import type { StyleProp, TextProps, TextStyle } from 'react-native';

import { Txt } from '@/shared/ui/Txt';

const TABULAR: TextStyle = { fontVariant: ['tabular-nums'] };

type ChartLabelProps = Omit<TextProps, 'style' | 'role'> & {
  children: React.ReactNode;
  strong?: boolean;
  /** A tick or label in a box of fixed width: held to one line and shrunk to fit. */
  fit?: boolean;
  style?: StyleProp<TextStyle>;
};

export function ChartLabel({ strong, style, ...props }: ChartLabelProps) {
  return (
    <Txt
      role="caption"
      tone={strong ? 'primary' : 'secondary'}
      dense
      {...props}
      style={[TABULAR, style]}
    />
  );
}
