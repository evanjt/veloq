import React from 'react';
import { StyleSheet, View } from 'react-native';
import { Text } from 'react-native-paper';

import { DENSE_TEXT_SCALE } from './DenseText';
import { FIT_MIN_FONT_SCALE } from './FitText';

import { useTheme } from '@/shared/app';
import { colors, darkColors, layout, spacing, typography, stroke } from '@/theme';

export interface DataTableRow {
  key: string;
  cells: string[];
}

export interface DataTableProps {
  /** One header per column, the unit carried in the header rather than every cell. */
  columns: string[];
  rows: DataTableRow[];
  /** Each row's test id is this prefix and the row's index. */
  rowTestIDPrefix?: string | undefined;
  /** Each column's share of the row's width, one per column. Equal when omitted. */
  columnWeights?: number[] | undefined;
}

/** A header wraps at word edges to this many lines, then shrinks rather than break a word. */
const HEADER_LINES = 2;

/**
 * A read-only table of values, every column after the first right-aligned in tabular figures.
 * A screen reader reads each row as one element, every cell after its column's header, so a row
 * makes sense heard alone. Columns cannot reflow, so text stops growing at the dense cap: a cell
 * stays whole on one line and shrinks to fit, and a header takes two lines before it shrinks.
 */
export function DataTable({ columns, rows, rowTestIDPrefix, columnWeights }: DataTableProps) {
  const { isDark } = useTheme();
  const textPrimary = isDark ? darkColors.textPrimary : colors.textPrimary;
  const textSecondary = isDark ? darkColors.textSecondary : colors.textSecondary;
  const divider = isDark ? darkColors.border : colors.border;
  const weight = (i: number) => (columnWeights ? { flex: columnWeights[i] ?? 1 } : null);

  return (
    <View>
      <View style={[styles.tableRow, { borderBottomColor: divider }]} accessibilityRole="header">
        {columns.map((column, i) => (
          <Text
            key={column}
            numberOfLines={HEADER_LINES}
            adjustsFontSizeToFit
            minimumFontScale={FIT_MIN_FONT_SCALE}
            maxFontSizeMultiplier={DENSE_TEXT_SCALE}
            style={[styles.header, weight(i), i > 0 && styles.numeric, { color: textSecondary }]}
          >
            {column}
          </Text>
        ))}
      </View>
      {rows.map((row, r) => (
        <View
          key={row.key}
          testID={rowTestIDPrefix ? `${rowTestIDPrefix}${r}` : undefined}
          accessible
          accessibilityLabel={row.cells
            .map((cell, i) => `${columns[i] ?? ''} ${cell}`.trim())
            .join(', ')}
          style={[styles.tableRow, { borderBottomColor: divider }]}
        >
          {row.cells.map((cell, i) => (
            <Text
              key={i}
              numberOfLines={1}
              adjustsFontSizeToFit
              minimumFontScale={FIT_MIN_FONT_SCALE}
              maxFontSizeMultiplier={DENSE_TEXT_SCALE}
              style={[styles.cell, weight(i), i > 0 && styles.numeric, { color: textPrimary }]}
            >
              {cell}
            </Text>
          ))}
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  tableRow: {
    flexDirection: 'row',
    gap: spacing.sm,
    paddingHorizontal: layout.screenPadding,
    paddingVertical: spacing.sm,
    borderBottomWidth: stroke.hairline,
  },
  header: {
    ...typography.label,
    flex: 1,
  },
  cell: {
    ...typography.bodySmall,
    flex: 1,
    fontVariant: ['tabular-nums'],
  },
  numeric: {
    textAlign: 'right',
  },
});
