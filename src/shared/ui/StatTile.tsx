/**
 * One number when the data is one number: a value with its unit, the label that
 * names it, an optional change and a caption.
 *
 * The value is a standalone figure that never updates in place, so it draws the
 * stat role with proportional digits. A live readout keeps the tabular role and is
 * not a tile. A tile sits on a dense surface, a grid of fixed columns, so every line
 * takes the dense cap and wraps rather than truncating.
 */

import React from 'react';
import { StyleSheet, View, type PressableProps, type TextStyle } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useTheme } from '@/shared/app';
import { absentLabel } from '@/shared/format/absent';
import { layout, opacity, spacing, verdictColor, type VerdictRung } from '@/theme';
import { composeAccessibilityLabel, type AccessibilityLabelPart } from './accessibilityLabel';
import { PressTarget } from './PressTarget';
import { Stack } from './Stack';
import { Txt, type TextRole } from './Txt';

/**
 * A change beside the value. The glyph is the arrow or sign the move is drawn
 * with and `spoken` is the move in words, so a tone is never the only carrier.
 */
export interface StatTileDelta {
  glyph: string;
  /** The change as printed, its unit included, when there is a figure for it. */
  text?: string | undefined;
  tone: VerdictRung;
  spoken: string;
}

/**
 * `sm` is a readout beside a chart, `md` a tile in a grid, `lg` a lone figure and
 * `hero` the one figure a sheet leads with.
 */
export type StatTileSize = 'sm' | 'md' | 'lg' | 'hero';

/**
 * `stacked` puts the value over its label, `inline` sets them on one baseline, and
 * `row` sets the label first and the value at the trailing edge, a named value in a list.
 */
export type StatTileLayout = 'stacked' | 'inline' | 'row';

export interface StatTileProps {
  label: string;
  /**
   * The label is spoken and not drawn, where a heading or a column beside the tile
   * already names the figure.
   */
  hideLabel?: boolean;
  /** The value as the engine's formatter printed it; the tile derives nothing. */
  value: string | number;
  unit?: string | undefined;
  delta?: StatTileDelta | undefined;
  caption?: string | undefined;
  size?: StatTileSize;
  layout?: StatTileLayout;
  align?: 'start' | 'center' | 'end';
  /**
   * `proportional` for a figure that is printed once; `tabular` for a readout whose
   * figure changes in place, so its width holds while the digits move.
   */
  figures?: 'proportional' | 'tabular';
  /** A text-grade colour the value is keyed to, such as a sport's; the primary text otherwise. */
  valueColor?: string | undefined;
  /**
   * The tile reads a chart, so its label takes the 12 px chart caption and never the
   * smaller label role.
   */
  chartText?: boolean;
  /** The tile is one button, and its label is drawn as the action. */
  onPress?: (() => void) | undefined;
  disabled?: boolean;
  /** A series colour drawn as a dot before the label, the key to a line on a chart. */
  keyColor?: string | undefined;
  keyTestID?: string | undefined;
  captionTestID?: string | undefined;
  /** Clips the caption to this many lines, so a long one never grows the tile. */
  captionLines?: number | undefined;
  /**
   * With `onPress`, `switch` makes the tile a toggle that speaks `checked`, and a tile
   * that is off is drawn dimmed with its label struck through.
   */
  pressRole?: 'button' | 'switch';
  checked?: boolean | undefined;
  /** Extra reach for a small tile, so a press still meets the minimum target. */
  hitSlop?: PressableProps['hitSlop'];
  /** The tile's own height, which `hitSlop` is sized against. */
  minHeight?: number | undefined;
  /** Replaces the label spoken from the tile's own parts. */
  accessibilityLabel?: string | undefined;
  /**
   * False inside a parent that is already one element and speaks the tile, so the
   * tile is not a second stop for a screen reader.
   */
  accessible?: boolean;
  testID?: string | undefined;
}

const VALUE_ROLE: Record<StatTileSize, TextRole> = {
  sm: 'metricValue',
  md: 'statsValue',
  lg: 'statsValueLarge',
  hero: 'headlineNumber',
};

/**
 * The type role a tile's value is drawn in at a size. A reader that sizes a box
 * or a skeleton for a tile takes its figure from here, so the size is set once.
 */
export function statValueRole(size: StatTileSize): TextRole {
  return VALUE_ROLE[size];
}

/** The stat role's figure variant switched off, every other attribute kept. */
const PROPORTIONAL_FIGURES: TextStyle = { fontVariant: [] };

/** The value as the tile prints it: the figure, then its unit after a space when there is one. */
export function printedStatValue(value: string | number, unit?: string | undefined): string {
  return unit ? `${value} ${unit}` : String(value);
}

/**
 * What the tile speaks for its parts: the parts composed, with an absent mark read as
 * no data so a screen reader never says it as minus.
 */
function speak(t: Parameters<typeof absentLabel>[1], ...parts: AccessibilityLabelPart[]): string {
  const text = composeAccessibilityLabel(...parts);
  return absentLabel(text, t) ?? text;
}

export function StatTile({
  label,
  hideLabel = false,
  value,
  unit,
  delta,
  caption,
  size = 'md',
  layout = 'stacked',
  align = 'start',
  figures = 'proportional',
  chartText = false,
  valueColor,
  keyColor,
  keyTestID,
  captionTestID,
  captionLines,
  pressRole = 'button',
  checked,
  hitSlop,
  minHeight,
  onPress,
  disabled = false,
  accessibilityLabel,
  accessible = true,
  testID,
}: StatTileProps) {
  const { isDark } = useTheme();
  const { t } = useTranslation();
  const centred = align === 'center';
  const ended = align === 'end';
  const printedValue = printedStatValue(value, unit);
  const spoken =
    accessibilityLabel ??
    speak(t, label, printedValue, delta && speak(t, delta.spoken, delta.text), caption);

  const valueLine = (
    <View
      style={[
        styles.valueRow,
        layout === 'row' && styles.rowValue,
        centred && styles.centredRow,
        ended && styles.endedRow,
      ]}
    >
      <Txt
        dense
        role={VALUE_ROLE[size]}
        testID={testID ? `${testID}-value` : undefined}
        style={[
          figures !== 'tabular' && PROPORTIONAL_FIGURES,
          valueColor !== undefined && { color: valueColor },
        ]}
      >
        {value}
        {unit ? (
          <Txt dense role="captionBold" tone="secondary">
            {' '}
            {unit}
          </Txt>
        ) : null}
      </Txt>
      {delta ? (
        <Txt
          dense
          role="captionBold"
          testID={testID ? `${testID}-delta` : undefined}
          accessibilityLabel={speak(t, delta.spoken, delta.text)}
          style={{ color: verdictColor(delta.tone, isDark) }}
        >
          {delta.text ? `${delta.glyph} ${delta.text}` : delta.glyph}
        </Txt>
      ) : null}
    </View>
  );
  const isOff = pressRole === 'switch' && checked === false;
  const labelText = (
    <Txt
      dense
      role={chartText ? 'caption' : 'label'}
      tone="secondary"
      style={[
        layout === 'stacked' && keyColor === undefined && styles.stackedLabel,
        layout === 'row' && styles.rowLabel,
        centred && styles.centredText,
        ended && styles.endedText,
        isOff && styles.struck,
      ]}
    >
      {label}
    </Txt>
  );
  const labelLine = hideLabel ? null : keyColor === undefined ? (
    labelText
  ) : (
    <Stack row style={layout === 'stacked' && styles.stackedLabel}>
      <View testID={keyTestID} style={[styles.keyDot, { backgroundColor: keyColor }]} />
      {labelText}
    </Stack>
  );
  const body = (
    <>
      {layout === 'inline' ? (
        <View style={styles.inlineRow}>
          {valueLine}
          {labelLine}
        </View>
      ) : layout === 'row' ? (
        <View style={styles.labelFirstRow}>
          {labelLine}
          {valueLine}
        </View>
      ) : (
        <>
          {valueLine}
          {labelLine}
        </>
      )}
      {caption ? (
        <Txt
          dense
          role="caption"
          tone="secondary"
          testID={captionTestID}
          numberOfLines={captionLines}
          style={[styles.captionGap, centred && styles.centredText, ended && styles.endedText]}
        >
          {caption}
        </Txt>
      ) : null}
    </>
  );
  const frame = [
    styles.tile,
    centred && styles.centred,
    ended && styles.ended,
    layout === 'row' && styles.rowTile,
    isOff && styles.off,
    minHeight !== undefined && { minHeight },
  ];

  if (onPress !== undefined) {
    return (
      <PressTarget
        testID={testID}
        accessibilityRole={pressRole}
        accessibilityLabel={spoken}
        accessibilityState={
          pressRole === 'switch' ? { checked: checked ?? false, disabled } : { disabled }
        }
        hitSlop={hitSlop}
        disabled={disabled}
        onPress={onPress}
        style={frame}
      >
        {body}
      </PressTarget>
    );
  }
  return (
    <View
      testID={testID}
      accessible={accessible}
      accessibilityLabel={accessible ? spoken : undefined}
      style={frame}
    >
      {body}
    </View>
  );
}

const styles = StyleSheet.create({
  tile: {},
  off: {
    opacity: opacity.dim,
  },
  struck: {
    textDecorationLine: 'line-through',
  },
  keyDot: {
    width: spacing.xsPlus,
    height: spacing.xsPlus,
    borderRadius: layout.borderRadiusFull,
    marginRight: spacing.xs,
  },
  centred: {
    alignItems: 'center',
  },
  valueRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'baseline',
    columnGap: spacing.xs,
  },
  centredRow: {
    justifyContent: 'center',
  },
  ended: {
    alignItems: 'flex-end',
  },
  endedRow: {
    justifyContent: 'flex-end',
  },
  endedText: {
    textAlign: 'right',
  },
  labelFirstRow: {
    flexDirection: 'row',
    alignItems: 'baseline',
    justifyContent: 'space-between',
    columnGap: spacing.xs,
  },
  rowTile: {
    justifyContent: 'center',
  },
  rowLabel: {
    flexShrink: 0,
  },
  rowValue: {
    flexShrink: 1,
  },
  inlineRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'baseline',
    columnGap: spacing.xs,
  },
  stackedLabel: {
    marginTop: spacing.xxs,
  },
  centredText: {
    textAlign: 'center',
  },
  captionGap: {
    marginTop: spacing.xxs,
  },
});
