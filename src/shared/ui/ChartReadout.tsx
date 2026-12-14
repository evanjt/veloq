/**
 * The values of a chart's selected point, or of its resting point while nothing is
 * selected, drawn as one row of stacked stat tiles, each value over its label so
 * three of them still share one line on a phone. The figures update in place under
 * the finger, so they keep the tabular role and do not jitter as digits change.
 */

import React from 'react';
import { StyleSheet, View, type PressableProps } from 'react-native';
import { spacing } from '@/theme';
import { StatTile } from './StatTile';

export interface ChartReadoutItem {
  /** Unique within the readout. */
  key: string;
  label: string;
  /** The value as its formatter printed it. */
  value: string;
  unit?: string | undefined;
  valueColor?: string | undefined;
  testID?: string | undefined;
  /** The series colour, drawn as a dot before the label. */
  keyColor?: string | undefined;
  keyTestID?: string | undefined;
  /** A short note beside the value, such as a zone name. */
  caption?: string | undefined;
  captionTestID?: string | undefined;
  /** With `onPress` the entry is a switch for its line, named `switchName`. */
  onPress?: (() => void) | undefined;
  switchName?: string | undefined;
  checked?: boolean | undefined;
  hitSlop?: PressableProps['hitSlop'];
  minHeight?: number | undefined;
}

export interface ChartReadoutProps {
  items: readonly ChartReadoutItem[];
  /** `end` sits the row at the chart's trailing edge, `spread` shares the width. */
  align?: 'end' | 'spread';
  /** Drops the bottom margin, for a readout set inside a header that has its own. */
  flush?: boolean;
  testID?: string | undefined;
}

export function ChartReadout({ items, align = 'end', flush = false, testID }: ChartReadoutProps) {
  return (
    <View
      testID={testID}
      style={[styles.row, align === 'spread' && styles.spread, flush && styles.flush]}
    >
      {items.map((item) => (
        <StatTile
          key={item.key}
          layout="stacked"
          size="sm"
          figures="tabular"
          chartText
          label={item.label}
          value={item.value}
          unit={item.unit}
          valueColor={item.valueColor}
          testID={item.testID}
          keyColor={item.keyColor}
          keyTestID={item.keyTestID}
          caption={item.caption}
          captionTestID={item.captionTestID}
          onPress={item.onPress}
          pressRole={item.onPress ? 'switch' : 'button'}
          checked={item.checked}
          hitSlop={item.hitSlop}
          minHeight={item.minHeight}
          accessibilityLabel={item.switchName}
        />
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'flex-end',
    columnGap: spacing.md,
    rowGap: spacing.xxs,
    marginBottom: spacing.sm,
  },
  flush: {
    marginBottom: 0,
  },
  spread: {
    justifyContent: 'space-around',
  },
});
