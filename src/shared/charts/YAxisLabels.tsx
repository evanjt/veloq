import React, { useCallback, useState } from 'react';
import { StyleSheet, View, useWindowDimensions, type LayoutChangeEvent } from 'react-native';

import { chartLabelHalo, spacing, typography } from '@/theme';
import { ChartLabel } from './ChartLabel';
import { yAxisLayout, yLabelBoxHeight, type AxisTick } from './axisLabels';
import type { Domain } from './cartesian';
import { useChartColors } from './useChartColors';

/** The height of one tick label's box. */
export const Y_LABEL_BOX = typography.caption.lineHeight;

interface YAxisLabelsProps {
  ticks: readonly AxisTick[];
  /** The plot's y domain, the same one its canvas draws with. */
  domain: Domain;
  /** The plot's top and bottom padding inside the box this overlay covers. */
  padding: { top?: number; bottom?: number };
  testID?: string;
}

/**
 * The value axis, drawn over the plot's left edge. Each label sits just above
 * its gridline on a surface-coloured halo, so the plot spans the box's whole
 * width and plots stacked on one date axis share a left edge. Place it as a
 * sibling of the plot, inside the box the plot fills.
 */
export function YAxisLabels({ ticks, domain, padding, testID }: YAxisLabelsProps) {
  const { surface } = useChartColors();
  const { fontScale } = useWindowDimensions();
  const labelBox = yLabelBoxHeight(Y_LABEL_BOX, fontScale);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const onLayout = useCallback((e: LayoutChangeEvent) => {
    const { width, height } = e.nativeEvent.layout;
    setSize((prev) => (prev.width === width && prev.height === height ? prev : { width, height }));
  }, []);
  const tops =
    size.height > 0
      ? yAxisLayout({
          width: size.width,
          height: size.height,
          padding,
          values: ticks.map((tick) => tick.value),
          domain,
          labelHeight: labelBox,
        }).labelTops
      : null;

  return (
    <View style={styles.overlay} onLayout={onLayout} pointerEvents="none" testID={testID}>
      {tops
        ? ticks.map((tick, i) => (
            <ChartLabel
              key={i}
              style={[
                chartLabelHalo,
                { textShadowColor: surface },
                styles.label,
                { top: tops[i] ?? 0, height: labelBox },
              ]}
              testID={tick.testID ?? (testID ? `${testID}-${i}` : undefined)}
            >
              {tick.label}
            </ChartLabel>
          ))
        : null}
    </View>
  );
}

const styles = StyleSheet.create({
  overlay: {
    ...StyleSheet.absoluteFill,
  },
  label: {
    position: 'absolute',
    left: spacing.xxs,
  },
});
