/**
 * The map credit a sheet draws, in the sheet's own text colour, as a centred line across the
 * sheet's top. The Map tab's filter sheet draws it in the flow under its handle. It is a child of
 * the sheet, so it moves with every frame of a drag. The text wraps rather than truncates, and no
 * parent gives it a fixed height: the credit is a licence condition.
 *
 * `floating` takes it out of the layout, over the sheet's top edge, and reports its height so the
 * sheet can keep its content clear of it. iOS follows the first child of each view to find the
 * scroll view a sheet tracks, so a credit in the flow ahead of the cards ends that search.
 */
import React, { useEffect } from 'react';
import { StyleSheet, type LayoutChangeEvent } from 'react-native';

import { useMapSheetCredit } from '@/shared/app/mapSheetCredit';
import { spacing } from '@/theme';

import { Txt } from './Txt';

export function MapSheetCreditLine({
  sheetKey,
  onHeightChange,
}: {
  sheetKey: string;
  onHeightChange?: (height: number) => void;
}) {
  const text = useMapSheetCredit(sheetKey);
  const shown = !!text;
  useEffect(() => {
    if (!shown) onHeightChange?.(0);
  }, [shown, onHeightChange]);
  if (!text) return null;
  return (
    <Txt
      role="micro"
      tone="secondary"
      dense
      testID="map-attribution-text"
      style={styles.text}
      onLayout={(event: LayoutChangeEvent) => onHeightChange?.(event.nativeEvent.layout.height)}
    >
      {text}
    </Txt>
  );
}

const styles = StyleSheet.create({
  text: {
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.xxs,
    textAlign: 'center',
  },
});
