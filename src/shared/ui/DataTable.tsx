import React, { useState } from 'react';
import { PixelRatio, StyleSheet, View, type LayoutChangeEvent } from 'react-native';
import { Text } from 'react-native-paper';

import { Dot } from './Dot';
import { DENSE_TEXT_SCALE } from './DenseText';
import { FIT_MIN_FONT_SCALE, FitText } from './FitText';

import { useTheme } from '@/shared/app';

import { markedRowStyle } from './Card';
import { PressTarget } from './PressTarget';
import { colors, darkColors, layout, spacing, typography, stroke } from '@/theme';

/** A cell's text with a colour dot ahead of it; the dot is drawn only and the text is what is read. */
interface DataTableDotCell {
  text: string;
  /** The dot's colour; a null colour draws the text alone. */
  dot: string | null;
}

type DataTableCell = string | DataTableDotCell;

export interface DataTableRow {
  key: string;
  cells: DataTableCell[];
  /** Makes the row a button; a row without it is read-only. */
  onPress?: (() => void) | undefined;
  /** Draws the marked wash, for the row a selection holds. */
  selected?: boolean | undefined;
  /** Overrides the prefix-and-index test id of this row. */
  testID?: string | undefined;
}

export interface DataTableProps {
  /** One header per column, the unit carried in the header rather than every cell. */
  columns: string[];
  rows: DataTableRow[];
  /** Each row's test id is this prefix and the row's index. */
  rowTestIDPrefix?: string | undefined;
  /** Each column's share of the row's width, one per column. Equal when omitted. */
  columnWeights?: number[] | undefined;
  /**
   * Columns that leave the table, in this order, when the rest would shrink below the minimum
   * font scale. Each is an index into `columns`; the first column is never dropped.
   */
  droppableColumns?: number[] | undefined;
}

/** The share of a font size an average glyph of tabular text takes. */
const GLYPH_EM = 0.6;

function cellText(cell: DataTableCell): string {
  return typeof cell === 'string' ? cell : cell.text;
}

/**
 * The columns that stay at a width. A column needs room for its longest cell, or header word, at
 * the smallest size text shrinks to; columns leave in `droppable` order until the rest fit.
 */
function visibleColumns(
  columns: string[],
  rows: DataTableRow[],
  width: number | null,
  droppable: number[] | undefined
): number[] {
  const all = columns.map((_, i) => i);
  if (width == null || !droppable?.length) return all;
  const fontScale = Math.min(PixelRatio.getFontScale(), DENSE_TEXT_SCALE);
  const glyph = typography.bodySmall.fontSize * fontScale * FIT_MIN_FONT_SCALE * GLYPH_EM;
  const need = (i: number) => {
    const header = Math.max(0, ...(columns[i] ?? '').split(/\s+/).map((w) => w.length));
    const cells = rows.map((row) => {
      const cell = row.cells[i];
      if (cell === undefined) return 0;
      return cellText(cell).length + (typeof cell !== 'string' && cell.dot ? DOT_EMS : 0);
    });
    return Math.ceil(Math.max(header, ...cells) * glyph);
  };
  const keep = new Set(all);
  const fits = () => {
    const shown = [...keep];
    const total = shown.reduce((sum, i) => sum + need(i), 0);
    return total + spacing.sm * (shown.length - 1) + 2 * layout.screenPadding <= width;
  };
  for (const i of droppable) {
    if (fits()) break;
    if (i > 0) keep.delete(i);
  }
  return all.filter((i) => keep.has(i));
}

/** The room a cell's dot and its gap take, in glyphs. */
const DOT_EMS = 2;

/** A header wraps at word edges to this many lines, then shrinks rather than break a word. */
const HEADER_LINES = 2;

/** Spacing added above and below a pressable row so its target reaches 48 dp. */
const PRESS_SLOP = { top: spacing.xs, bottom: spacing.xs };

function rowLabel(row: DataTableRow, columns: string[], shown: number[]): string {
  return shown
    .map((i) =>
      `${columns[i] ?? ''} ${row.cells[i] === undefined ? '' : cellText(row.cells[i])}`.trim()
    )
    .join(', ');
}

/**
 * A table of values, every column after the first right-aligned in tabular figures.
 * A screen reader reads each row as one element, every cell after its column's header, so a row
 * makes sense heard alone. Columns cannot reflow, so text stops growing at the dense cap: a cell
 * stays whole on one line and shrinks to fit, and a header takes two lines before it shrinks.
 */
export function DataTable({
  columns,
  rows,
  rowTestIDPrefix,
  columnWeights,
  droppableColumns,
}: DataTableProps) {
  const { isDark } = useTheme();
  const [width, setWidth] = useState<number | null>(null);
  const onLayout = (event: LayoutChangeEvent) => setWidth(event.nativeEvent.layout.width);
  const shown = visibleColumns(columns, rows, width, droppableColumns);
  const textPrimary = isDark ? darkColors.textPrimary : colors.textPrimary;
  const textSecondary = isDark ? darkColors.textSecondary : colors.textSecondary;
  const divider = isDark ? darkColors.border : colors.border;
  const weight = (i: number) => (columnWeights ? { flex: columnWeights[i] ?? 1 } : null);

  const renderCells = (row: DataTableRow) =>
    shown.map((i, position) => {
      const cell = row.cells[i] ?? '';
      const style = [
        styles.cell,
        weight(i),
        position > 0 && styles.numeric,
        { color: textPrimary },
      ];
      if (typeof cell === 'string' || !cell.dot) {
        return (
          <FitText key={i} maxFontSizeMultiplier={DENSE_TEXT_SCALE} style={style}>
            {cellText(cell)}
          </FitText>
        );
      }
      return (
        <View key={i} style={[styles.dotCell, weight(i)]}>
          <Dot color={cell.dot} testID={`${row.key}-dot`} />
          <FitText maxFontSizeMultiplier={DENSE_TEXT_SCALE} style={[style, styles.dotText]}>
            {cell.text}
          </FitText>
        </View>
      );
    });

  return (
    <View onLayout={onLayout} testID="data-table">
      <View accessibilityRole="header">
        <View style={styles.tableRow}>
          {shown.map((i, position) => (
            <Text
              key={columns[i]}
              numberOfLines={HEADER_LINES}
              adjustsFontSizeToFit
              minimumFontScale={FIT_MIN_FONT_SCALE}
              maxFontSizeMultiplier={DENSE_TEXT_SCALE}
              style={[
                styles.header,
                weight(i),
                position > 0 && styles.numeric,
                { color: textSecondary },
              ]}
            >
              {columns[i]}
            </Text>
          ))}
        </View>
        <View style={[styles.divider, { backgroundColor: divider }]} />
      </View>
      {rows.map((row, r) => (
        <View key={row.key}>
          {row.onPress ? (
            // press-area: a table row, drawn short and held to the minimum target by its slop
            <PressTarget
              onPress={row.onPress}
              hitSlop={PRESS_SLOP}
              accessibilityRole="button"
              accessibilityState={{ selected: row.selected === true }}
              testID={row.testID ?? (rowTestIDPrefix ? `${rowTestIDPrefix}${r}` : undefined)}
              accessibilityLabel={rowLabel(row, columns, shown)}
              style={[styles.tableRow, row.selected === true && markedRowStyle]}
            >
              {renderCells(row)}
            </PressTarget>
          ) : (
            <View
              testID={row.testID ?? (rowTestIDPrefix ? `${rowTestIDPrefix}${r}` : undefined)}
              accessible
              accessibilityLabel={rowLabel(row, columns, shown)}
              style={styles.tableRow}
            >
              {renderCells(row)}
            </View>
          )}
          <View style={[styles.divider, { backgroundColor: divider }]} />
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
  },
  // The hairline sits inside the screen padding, so it starts and ends at the text's keyline.
  divider: {
    height: stroke.hairline,
    marginHorizontal: layout.screenPadding,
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
  dotCell: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
  },
  // The text fills what the dot leaves, so it shrinks inside its own box.
  dotText: {
    flex: 1,
    textAlign: 'left',
  },
  numeric: {
    textAlign: 'right',
  },
});
