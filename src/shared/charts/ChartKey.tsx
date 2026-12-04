/**
 * The key to a chart's series: one wrapping row. Each entry is a mark drawn the
 * way the plot draws it, a dot, a line bar, a triangle or a square cell, then
 * its name in the chart label role. A chart renders its key through this row
 * and lays out none of its own.
 */

import React, { type ReactNode } from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import { Text } from 'react-native-paper';

import { chartStyles, layout, spacing } from '@/theme';
import { KeyDot } from '@/shared/ui/KeyDot';
import { ChartMarkKey, TriangleKey, type ChartMarkKeyKind } from './ChartMarks';

/**
 * The mark an entry keys its name to. A colour is unset while it is still to
 * be read, as a dot's is.
 */
export type ChartKeyMark =
  /** A filled dot in the series colour. */
  | { kind: 'dot'; color: string | undefined }
  /** A short line bar in the series colour. */
  | { kind: 'swatch'; color: string | undefined }
  /** A square cell of a fixed size, for a bin on a colour scale. */
  | { kind: 'cell'; color: string | undefined; size: number }
  /** The eFTP triangle. */
  | { kind: 'triangle'; color: string }
  /** A chart mark drawn in its own canvas, as the plot draws it. */
  | { kind: 'mark'; mark: ChartMarkKeyKind; color?: string };

export type ChartKeyEntry = ChartKeyMark & {
  label: ReactNode;
  /** Set on the entry's row. */
  testID?: string;
  /** Set on the mark. */
  markTestID?: string;
  /** Set on the label's text. */
  labelTestID?: string;
};

interface ChartKeyProps {
  entries: readonly ChartKeyEntry[];
  isDark: boolean;
  testID?: string;
  style?: StyleProp<ViewStyle>;
  /** Caps the label's font scale, for a key set at a dense text size. */
  maxFontSizeMultiplier?: number;
}

/** A line bar's size, the swatch the route key draws. */
const SWATCH_WIDTH = spacing.md;
const SWATCH_HEIGHT = spacing.xs;

function KeyMark({ entry }: { entry: ChartKeyEntry }) {
  const testID = entry.markTestID;
  switch (entry.kind) {
    case 'dot':
      return <KeyDot color={entry.color} testID={testID} />;
    case 'swatch':
      return <View testID={testID} style={[styles.swatch, { backgroundColor: entry.color }]} />;
    case 'cell':
      return (
        <View
          testID={testID}
          style={{
            width: entry.size,
            height: entry.size,
            borderRadius: layout.borderRadiusXs,
            backgroundColor: entry.color,
          }}
        />
      );
    case 'triangle':
      return <TriangleKey color={entry.color} {...(testID ? { testID } : {})} />;
    case 'mark':
      return (
        <ChartMarkKey
          mark={entry.mark}
          {...(entry.color ? { color: entry.color } : {})}
          {...(testID ? { testID } : {})}
        />
      );
  }
}

export function ChartKey({ entries, isDark, testID, style, maxFontSizeMultiplier }: ChartKeyProps) {
  return (
    <View style={[styles.key, style]} testID={testID}>
      {entries.map((entry, index) => (
        <View key={index} style={styles.entry} testID={entry.testID}>
          <KeyMark entry={entry} />
          <Text
            testID={entry.labelTestID}
            maxFontSizeMultiplier={maxFontSizeMultiplier}
            style={[chartStyles.chartLabel, isDark && chartStyles.chartLabelDark]}
          >
            {entry.label}
          </Text>
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  key: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'center',
    columnGap: spacing.md,
    rowGap: spacing.xs,
  },
  entry: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xsPlus,
  },
  swatch: {
    width: SWATCH_WIDTH,
    height: SWATCH_HEIGHT,
    borderRadius: layout.borderRadiusFull,
  },
});
