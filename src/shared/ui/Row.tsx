import React from 'react';
import { Platform, StyleSheet, Text, View, type ViewInstance } from 'react-native';

import { useTheme } from '@/shared/app';
import {
  colors,
  darkColors,
  iconSize,
  layout,
  opacity,
  slopToMinTapTarget,
  spacing,
  stroke,
  typography,
} from '@/theme';
import { Icon, type IconName } from './Icon';
import { accessibleActions, type AccessibleAction } from './accessibleActions';
import { PressTarget } from './PressTarget';
import { useLargeText } from './useLargeText';

/** One size for every glyph a row draws at its edges, so rows in a list match. */
const glyphSize = iconSize.md;

interface RowBaseProps {
  children: React.ReactNode;
  testID?: string | undefined;
  /** Greys a pressable row and stops its press. */
  disabled?: boolean | undefined;
  /**
   * The row's leading glyph. The row sizes it and inks it from its behaviour, so
   * a navigate row and an external row draw their glyphs alike.
   */
  icon?: IconName | undefined;
  /**
   * `warning` inks the leading glyph in the warning tone, for a row that reports
   * a fixable failure. `danger` inks it in the error tone, for a row whose state
   * blocks something the athlete relies on.
   */
  iconTone?: 'warning' | 'danger' | undefined;
  /**
   * A control at the trailing edge, such as an info button. On a pressable row it
   * sits beside the row's target rather than inside it, so a screen reader reaches
   * the row and the accessory as two controls.
   */
  accessory?: React.ReactNode;
  /**
   * The row's value, printed at the trailing edge after its name and before any
   * accessory, so a settings value reads after what it is the value of.
   */
  value?: string | undefined;
  valueTestID?: string | undefined;
  /**
   * A button the row carries beside its text. Past the dense cap it drops under the
   * text instead, so a button that keeps its width cannot squeeze the text to a word a line.
   */
  action?: React.ReactNode;
  /**
   * `row` pads the row's own edges, for a row that is the full width of its
   * screen or card. `none` leaves them to a container that already pads, such as
   * a list inside a card.
   */
  inset?: 'row' | 'none' | undefined;
  /** Drops the row's vertical padding, so a row of one line is held at the tap-target height alone. */
  dense?: boolean | undefined;
  /**
   * The height the row's content draws at, when that is under the tap target. The row is drawn at
   * that height and its hit slop lifts the target to the platform minimum, for a row that sits
   * inside a card whose own height is budgeted.
   */
  drawnHeight?: number | undefined;
  /** The row's target, for a sheet that anchors to the control that opened it. */
  ref?: React.Ref<ViewInstance>;
}

/**
 * What pressing a row does. `navigate` opens another screen or sheet and draws
 * the disclosure chevron; `external` leaves the app for a web page, is announced
 * as a link and draws the open-in-new glyph; `act` runs something where the row
 * stands and draws none, so a destructive row is marked by its colour and words
 * alone; `select` chooses the row among its siblings and is announced as a radio.
 * While `selected` it draws one marker, in each platform's own idiom for a single
 * choice: a radio at the leading edge on Android, a check at the trailing edge
 * elsewhere. Its row takes no tint, so the marker is the only cue.
 */
export type RowBehaviour = 'navigate' | 'external' | 'act' | 'select';

export type RowProps =
  | (RowBaseProps & {
      onPress?: undefined;
      accessibilityLabel?: undefined;
      accessibilityValue?: undefined;
      busy?: undefined;
      selected?: undefined;
      actions?: undefined;
      behaviour?: undefined;
    })
  | (RowBaseProps & {
      onPress: () => void;
      /**
       * Replaces everything the row draws for a screen reader, so it carries the
       * row's values as well as its name (`composeAccessibilityLabel`).
       */
      accessibilityLabel: string;
      /** The row's current value or state, read after its name. */
      accessibilityValue?: string | undefined;
      /** The row's own action is running. */
      busy?: boolean | undefined;
      /** The row is the one chosen among its siblings, announced as selected. */
      selected?: boolean | undefined;
      /** What a hold or a swipe on the row offers a screen reader, beside its press. */
      actions?: readonly AccessibleAction[] | undefined;
      behaviour: RowBehaviour;
    });

export function Row({
  children,
  testID,
  onPress,
  accessibilityLabel,
  accessibilityValue,
  disabled,
  accessory,
  value,
  valueTestID,
  action,
  behaviour,
  busy,
  selected,
  actions,
  icon,
  iconTone,
  inset = 'row',
  dense,
  drawnHeight,
  ref,
}: RowProps) {
  const { isDark } = useTheme();
  const largeText = useLargeText();
  const palette = isDark ? darkColors : colors;
  const glyphColour = palette.textSecondary;
  const accent = palette.actionPrimary;
  const chosen = behaviour === 'select' && selected === true;
  const radioAtLeadingEdge = Platform.OS === 'android';
  const leadingInk =
    iconTone === 'warning'
      ? palette.warningText
      : iconTone === 'danger'
        ? palette.errorText
        : behaviour === 'external'
          ? palette.actionLink
          : glyphColour;
  const leadingGlyph =
    icon === undefined ? null : (
      <Icon testID="row-leading" name={icon} size={glyphSize} color={leadingInk} />
    );
  const valueText =
    value === undefined ? null : (
      <Text
        testID={valueTestID}
        style={[styles.value, { color: isDark ? darkColors.textPrimary : colors.textPrimary }]}
      >
        {value}
      </Text>
    );

  if (!onPress) {
    const stacked = action != null && largeText;
    const content = (
      <>
        {leadingGlyph}
        {children}
        {valueText}
        {accessory}
        {stacked ? null : action}
      </>
    );
    if (stacked) {
      return (
        <View
          ref={ref}
          testID={testID}
          style={[styles.stack, inset === 'none' ? styles.flush : styles.stackInset]}
        >
          <View style={[styles.row, styles.flush, styles.dense]}>{content}</View>
          <View style={styles.stackedAction}>{action}</View>
        </View>
      );
    }
    return (
      <View ref={ref} testID={testID} style={[styles.row, inset === 'none' && styles.flush]}>
        {content}
      </View>
    );
  }

  const target = (
    <PressTarget
      ref={ref}
      testID={testID}
      accessibilityRole={
        behaviour === 'external' ? 'link' : behaviour === 'select' ? 'radio' : 'button'
      }
      accessibilityLabel={accessibilityLabel}
      accessibilityValue={accessibilityValue ? { text: accessibilityValue } : undefined}
      accessibilityState={
        disabled || busy || selected !== undefined
          ? {
              disabled: !!disabled,
              ...(busy && { busy: true }),
              ...(selected !== undefined && { selected }),
            }
          : undefined
      }
      {...accessibleActions(actions)}
      onPress={onPress}
      disabled={disabled}
      hitSlop={drawnHeight === undefined ? undefined : slopToMinTapTarget(drawnHeight)}
      style={[
        styles.row,
        inset === 'none' && styles.flush,
        (dense || drawnHeight !== undefined) && styles.dense,
        drawnHeight !== undefined && { minHeight: drawnHeight },
        accessory != null && styles.besideAccessory,
        disabled && styles.disabled,
      ]}
    >
      {behaviour === 'select' && radioAtLeadingEdge ? (
        <View
          testID="row-radio"
          style={[styles.ring, { borderColor: chosen ? accent : palette.textSecondary }]}
        >
          {chosen ? (
            <View testID="row-radio-dot" style={[styles.dot, { backgroundColor: accent }]} />
          ) : null}
        </View>
      ) : null}
      {leadingGlyph}
      {children}
      {valueText}
      {behaviour === 'navigate' ? (
        <Icon testID="row-chevron" name="chevron-right" size={glyphSize} color={glyphColour} />
      ) : behaviour === 'select' ? (
        selected && !radioAtLeadingEdge ? (
          <Icon
            testID="row-selected"
            name="check"
            size={glyphSize}
            color={isDark ? darkColors.actionPrimary : colors.actionPrimary}
          />
        ) : null
      ) : behaviour === 'external' ? (
        <Icon testID="row-external" name="open-in-new" size={glyphSize} color={glyphColour} />
      ) : null}
    </PressTarget>
  );

  if (accessory == null) return target;

  return (
    <View style={styles.withAccessory}>
      {target}
      {accessory}
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
    minHeight: layout.minTapTarget,
  },
  flush: {
    paddingHorizontal: 0,
  },
  stack: {
    flexDirection: 'column',
    gap: spacing.sm,
  },
  stackInset: {
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
  },
  stackedAction: {
    alignSelf: 'flex-start',
  },
  dense: {
    paddingVertical: 0,
  },
  ring: {
    width: iconSize.md,
    height: iconSize.md,
    borderRadius: layout.borderRadiusFull,
    borderWidth: stroke.two,
    justifyContent: 'center',
    alignItems: 'center',
  },
  dot: {
    width: iconSize.md / 2,
    height: iconSize.md / 2,
    borderRadius: layout.borderRadiusFull,
  },
  besideAccessory: {
    flex: 1,
    paddingRight: 0,
  },
  withAccessory: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingRight: spacing.md,
  },
  disabled: {
    opacity: opacity.disabled,
  },
  value: {
    ...typography.bodySmallBold,
    fontVariant: ['tabular-nums' as const],
    marginLeft: 'auto',
    flexShrink: 1,
    textAlign: 'right',
  },
});
