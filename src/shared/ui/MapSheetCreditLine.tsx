/**
 * The map credit as the first line inside a map sheet, under its handle or grabber, in the sheet's
 * own text colour. It is a child of the sheet, so it moves with every frame of a drag. The text
 * wraps rather than truncates: the credit is a licence condition.
 *
 * `floating` takes it out of the layout, over the sheet's top edge, and reports its height so the
 * sheet can keep its content clear of it. iOS follows the first child of each view to find the
 * scroll view a sheet tracks, so a credit in the flow ahead of the cards ends that search.
 */
import React, { useEffect } from 'react';
import { StyleSheet, type LayoutChangeEvent } from 'react-native';

import { useMapSheetCredit } from '@/shared/app/mapSheetCredit';
import { useTheme } from '@/shared/app/useTheme';
import { colors, darkColors, spacing, typography } from '@/theme';

import { DenseText } from './DenseText';

export function MapSheetCreditLine({
  sheetKey,
  floating = false,
  onHeightChange,
}: {
  sheetKey: string;
  floating?: boolean;
  onHeightChange?: (height: number) => void;
}) {
  const text = useMapSheetCredit(sheetKey);
  const { isDark } = useTheme();
  const shown = !!text;
  useEffect(() => {
    if (!shown) onHeightChange?.(0);
  }, [shown, onHeightChange]);
  if (!text) return null;
  return (
    <DenseText
      testID="map-attribution-text"
      style={[
        styles.text,
        floating && styles.floating,
        { color: (isDark ? darkColors : colors).textSecondary },
      ]}
      onLayout={(event: LayoutChangeEvent) => onHeightChange?.(event.nativeEvent.layout.height)}
    >
      {text}
    </DenseText>
  );
}

const styles = StyleSheet.create({
  text: {
    ...typography.micro,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.xxs,
    textAlign: 'right',
  },
  floating: {
    position: 'absolute',
    top: 0,
    start: 0,
    end: 0,
  },
});
