import React from 'react';
import { View, StyleSheet } from 'react-native';
import { Text } from 'react-native-paper';
import { RoundedRect, Path, Circle, Line, vec, DashPathEffect } from '@shopify/react-native-skia';
import { Canvas } from '@/shared/ui/SkiaCanvas';
import { Stack } from '@/shared/ui/Stack';
import { useTranslation } from 'react-i18next';
import { useTheme } from '@/shared/app';
import {
  colors,
  darkColors,
  spacing,
  contributionRamp,
  layout,
  typography,
  colorWithOpacity,
  ink,
  opacity,
  stroke,
  sizes,
  chartHeight,
} from '@/theme';

const COLS = 7;
const ROWS = 5;
const CELL_SIZE = 16;
const GAP = 3;

// Hardcoded intensity grid (5 rows x 7 cols)
const GRID: number[][] = [
  [0, 1, 2, 0, 3, 1, 0],
  [1, 3, 0, 2, 4, 0, 1],
  [0, 2, 4, 1, 0, 3, 2],
  [2, 0, 1, 3, 2, 4, 0],
  [1, 4, 0, 2, 1, 0, 3],
];

// Selected cell position (row 2, col 2 - a high-intensity day)
const SELECTED_ROW = 2;
const SELECTED_COL = 2;

const HEATMAP_WIDTH = COLS * (CELL_SIZE + GAP) - GAP;
const HEATMAP_HEIGHT = ROWS * (CELL_SIZE + GAP) - GAP;

// HRV sparkline data (illustrative, ~30 days)
const HRV_VALUES = [
  38, 42, 35, 48, 44, 40, 52, 45, 39, 55, 50, 43, 47, 58, 42, 53, 48, 44, 60, 55, 50, 46, 52, 48,
  56, 51, 45, 62, 58, 52,
];
const SPARKLINE_WIDTH = HEATMAP_WIDTH;
const SPARKLINE_HEIGHT = chartHeight.strip;
const SPARKLINE_PADDING = spacing.xs;

// RHR sparkline data (illustrative, ~30 days)
const RHR_VALUES = [
  58, 56, 59, 55, 57, 60, 54, 56, 58, 53, 55, 57, 52, 54, 58, 53, 55, 57, 51, 53, 55, 57, 54, 56,
  52, 54, 57, 50, 52, 54,
];

// Build Skia path from values
function buildSparklinePath(
  values: number[],
  width: number,
  height: number,
  padX: number,
  padY: number
): string {
  const minVal = Math.min(...values);
  const maxVal = Math.max(...values);
  const range = maxVal - minVal || 1;
  const drawW = width - padX * 2;
  const drawH = height - padY * 2;

  return values
    .map((v, i) => {
      const x = padX + (i / (values.length - 1)) * drawW;
      const y = padY + drawH - ((v - minVal) / range) * drawH;
      return `${i === 0 ? 'M' : 'L'}${x},${y}`;
    })
    .join(' ');
}

// Compute selected point position on sparkline
function getPointPos(
  values: number[],
  index: number,
  width: number,
  height: number,
  padX: number,
  padY: number
) {
  const minVal = Math.min(...values);
  const maxVal = Math.max(...values);
  const range = maxVal - minVal || 1;
  const drawW = width - padX * 2;
  const drawH = height - padY * 2;
  const x = padX + (index / (values.length - 1)) * drawW;
  const y = padY + drawH - ((values[index] - minVal) / range) * drawH;
  return { x, y };
}

// Which data point corresponds to the selected heatmap cell
const SELECTED_DATA_INDEX = 18;

export function HeatmapSlide() {
  const { t } = useTranslation();
  const { isDark } = useTheme();
  // The calendar's own ramp and series colours, so the picture matches the screen in either theme.
  const palette = contributionRamp[isDark ? 'dark' : 'light'];
  const theme = isDark ? darkColors : colors;
  const hrvColor = theme.chartHrv;
  const rhrColor = theme.chartRhr;
  const primaryColor = theme.actionPrimary;
  const mutedColor = theme.textSecondary;
  const valueColor = theme.textPrimary;
  const dashLineColor = isDark
    ? colorWithOpacity(ink.white, opacity.tint4)
    : colorWithOpacity(ink.black, opacity.tint2);

  const selectedCellX = SELECTED_COL * (CELL_SIZE + GAP);
  const selectedCellY = SELECTED_ROW * (CELL_SIZE + GAP);

  const hrvPath = buildSparklinePath(
    HRV_VALUES,
    SPARKLINE_WIDTH,
    SPARKLINE_HEIGHT,
    SPARKLINE_PADDING,
    SPARKLINE_PADDING
  );
  const rhrPath = buildSparklinePath(
    RHR_VALUES,
    SPARKLINE_WIDTH,
    SPARKLINE_HEIGHT,
    SPARKLINE_PADDING,
    SPARKLINE_PADDING
  );

  const hrvPoint = getPointPos(
    HRV_VALUES,
    SELECTED_DATA_INDEX,
    SPARKLINE_WIDTH,
    SPARKLINE_HEIGHT,
    SPARKLINE_PADDING,
    SPARKLINE_PADDING
  );
  const rhrPoint = getPointPos(
    RHR_VALUES,
    SELECTED_DATA_INDEX,
    SPARKLINE_WIDTH,
    SPARKLINE_HEIGHT,
    SPARKLINE_PADDING,
    SPARKLINE_PADDING
  );

  const totalHeight = HEATMAP_HEIGHT + 8 + SPARKLINE_HEIGHT + 4 + SPARKLINE_HEIGHT;

  return (
    <View style={styles.container}>
      <Canvas style={{ width: HEATMAP_WIDTH, height: totalHeight }}>
        {/* Heatmap grid */}
        {GRID.flatMap((row, rowIdx) =>
          row.map((intensity, colIdx) => (
            <RoundedRect
              key={`cell-${rowIdx}-${colIdx}`}
              x={colIdx * (CELL_SIZE + GAP)}
              y={rowIdx * (CELL_SIZE + GAP)}
              width={CELL_SIZE}
              height={CELL_SIZE}
              r={3}
              color={palette[intensity]}
            />
          ))
        )}

        {/* Selected cell outline */}
        <RoundedRect
          x={selectedCellX - 1.5}
          y={selectedCellY - 1.5}
          width={CELL_SIZE + 3}
          height={CELL_SIZE + 3}
          r={4}
          color="transparent"
          style="stroke"
          strokeWidth={stroke.two}
        >
          {/* Workaround: use the color prop for stroke color via a nested approach */}
        </RoundedRect>
        {/* Outline as a separate stroked rect with primary color */}
        <RoundedRect
          x={selectedCellX - 1.5}
          y={selectedCellY - 1.5}
          width={CELL_SIZE + 3}
          height={CELL_SIZE + 3}
          r={4}
          color={primaryColor}
          style="stroke"
          strokeWidth={stroke.two}
        />

        {/* Vertical dashed line from selected cell to sparklines */}
        <Line
          p1={vec(hrvPoint.x, HEATMAP_HEIGHT + 4)}
          p2={vec(hrvPoint.x, totalHeight)}
          color={dashLineColor}
          strokeWidth={stroke.one}
        >
          <DashPathEffect intervals={[3, 3]} />
        </Line>

        {/* HRV sparkline */}
        <Path
          path={hrvPath}
          color={hrvColor}
          style="stroke"
          strokeWidth={stroke.two}
          strokeCap="round"
          strokeJoin="round"
          transform={[{ translateY: HEATMAP_HEIGHT + 8 }]}
        />
        {/* HRV selected point */}
        <Circle cx={hrvPoint.x} cy={hrvPoint.y + HEATMAP_HEIGHT + 8} r={4} color={hrvColor} />
        <Circle cx={hrvPoint.x} cy={hrvPoint.y + HEATMAP_HEIGHT + 8} r={2} color={theme.surface} />

        {/* RHR sparkline */}
        <Path
          path={rhrPath}
          color={rhrColor}
          style="stroke"
          strokeWidth={stroke.two}
          strokeCap="round"
          strokeJoin="round"
          transform={[{ translateY: HEATMAP_HEIGHT + 8 + SPARKLINE_HEIGHT + 4 }]}
        />
        {/* RHR selected point */}
        <Circle
          cx={rhrPoint.x}
          cy={rhrPoint.y + HEATMAP_HEIGHT + 8 + SPARKLINE_HEIGHT + 4}
          r={4}
          color={rhrColor}
        />
        <Circle
          cx={rhrPoint.x}
          cy={rhrPoint.y + HEATMAP_HEIGHT + 8 + SPARKLINE_HEIGHT + 4}
          r={2}
          color={theme.surface}
        />
      </Canvas>

      {/* Sparkline labels */}
      <View style={styles.labels}>
        <Stack row gap="xsPlus">
          <View style={[styles.dot, { backgroundColor: hrvColor }]} />
          <Text style={[styles.labelText, { color: mutedColor }]}>{t('metrics.hrv')}</Text>
          <Text style={[styles.valueText, { color: valueColor }]}>
            {HRV_VALUES[SELECTED_DATA_INDEX]} {t('units.ms')}
          </Text>
        </Stack>
        <Stack row gap="xsPlus">
          <View style={[styles.dot, { backgroundColor: rhrColor }]} />
          <Text style={[styles.labelText, { color: mutedColor }]}>
            {t('wellness.restingHR' as never)}
          </Text>
          <Text style={[styles.valueText, { color: valueColor }]}>
            {RHR_VALUES[SELECTED_DATA_INDEX]} {t('units.bpm')}
          </Text>
        </Stack>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    alignItems: 'center',
    paddingVertical: spacing.xs,
    gap: spacing.sm,
  },
  labels: {
    gap: spacing.xs,
    alignSelf: 'stretch',
    paddingHorizontal: spacing.md,
  },
  dot: {
    width: sizes.dotSm,
    height: sizes.dotSm,
    borderRadius: layout.borderRadiusFull,
  },
  labelText: {
    ...typography.caption,
    flex: 1,
  },
  valueText: {
    ...typography.captionBold,
  },
});
