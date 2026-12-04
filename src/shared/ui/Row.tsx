import React from 'react';
import { StyleSheet, Text, View, type ViewInstance } from 'react-native';

import { useTheme } from '@/shared/app';
import { colors, darkColors, iconSize, layout, opacity, spacing, typography } from '@/theme';
import { Icon } from './Icon';
import { PressTarget } from './PressTarget';

interface RowBaseProps {
  children: React.ReactNode;
  testID?: string | undefined;
  /** Greys a pressable row and stops its press. */
  disabled?: boolean | undefined;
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
   * `row` pads the row's own edges, for a row that is the full width of its
   * screen or card. `none` leaves them to a container that already pads, such as
   * a list inside a card.
   */
  inset?: 'row' | 'none' | undefined;
  /** The row's target, for a sheet that anchors to the control that opened it. */
  ref?: React.Ref<ViewInstance>;
}

/**
 * What pressing a row does. `navigate` opens another screen or sheet and draws
 * the disclosure chevron; `external` leaves the app for a web page, is announced
 * as a link and draws the open-in-new glyph; `act` runs something where the row
 * stands and draws none, so a destructive row is marked by its colour and words
 * alone.
 */
export type RowBehaviour = 'navigate' | 'external' | 'act';

export type RowProps =
  | (RowBaseProps & {
      onPress?: undefined;
      accessibilityLabel?: undefined;
      accessibilityValue?: undefined;
      busy?: undefined;
      selected?: undefined;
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
  behaviour,
  busy,
  selected,
  inset = 'row',
  ref,
}: RowProps) {
  const { isDark } = useTheme();
  const glyphColour = isDark ? darkColors.textSecondary : colors.textSecondary;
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
    return (
      <View ref={ref} testID={testID} style={[styles.row, inset === 'none' && styles.flush]}>
        {children}
        {valueText}
        {accessory}
      </View>
    );
  }

  const target = (
    <PressTarget
      ref={ref}
      testID={testID}
      accessibilityRole={behaviour === 'external' ? 'link' : 'button'}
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
      onPress={onPress}
      disabled={disabled}
      style={[
        styles.row,
        inset === 'none' && styles.flush,
        accessory != null && styles.besideAccessory,
        disabled && styles.disabled,
      ]}
    >
      {children}
      {valueText}
      {behaviour === 'navigate' ? (
        <Icon testID="row-chevron" name="chevron-right" size={iconSize.md} color={glyphColour} />
      ) : behaviour === 'external' ? (
        <Icon testID="row-external" name="open-in-new" size={iconSize.md} color={glyphColour} />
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
    paddingVertical: spacing.md,
    minHeight: layout.minTapTarget,
  },
  flush: {
    paddingHorizontal: 0,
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
    marginLeft: 'auto',
    flexShrink: 1,
    textAlign: 'right',
  },
});
