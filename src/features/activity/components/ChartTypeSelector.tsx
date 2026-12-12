import React, { useCallback, useEffect, useState } from 'react';
import {
  I18nManager,
  ScrollView,
  View,
  StyleSheet,
  type LayoutChangeEvent,
  type ViewStyle,
} from 'react-native';
import { GestureDetector } from 'react-native-gesture-handler';
import { LinearGradient } from 'expo-linear-gradient';
import { Txt } from '@/shared/ui/Txt';
import { useTheme } from '@/shared/app';
import { PressTarget, usePagerScrollerGesture } from '@/shared/ui';
import { stackStyle } from '@/shared/ui/Stack';
import { useTranslation } from 'react-i18next';
import {
  chartStreamColour,
  colors,
  colorWithOpacity,
  darkColors,
  layout,
  opacity,
  slopToMinTapTarget,
  spacing,
  stroke,
  typography,
} from '@/theme';
import { chartTypeLabel, type ChartConfig } from '@/features/activity/lib/chartConfig';

interface ChartTypeSelectorProps {
  /** Available chart types (only those with data) */
  available: ChartConfig[];
  /** Currently selected chart type IDs */
  selected: string[];
  /** Toggle a chart type on/off */
  onToggle: (id: string) => void;
  /** The ground the row sits on, which its trailing fade blends into; a card's by default. */
  ground?: string | undefined;
  /** Centre the chips while they fit, as the full screen view lays them out. */
  centred?: boolean | undefined;
  /** The widest drawn chip, zero until measured, so a row can size itself beside the strip. */
  onChipWidth?: ((width: number) => void) | undefined;
}

/**
 * The activity streams' toggles, which are also their legend: one chip per
 * stream on one line, keyed by a short line in its colour and named in the
 * text colour. A tap draws or removes its lane, and each lane carries its own
 * value. The row scrolls sideways when the chips overflow it, and the tab
 * pager waits on it, so a swipe on the row scrolls the row.
 */
export function ChartTypeSelector({
  available,
  selected,
  onToggle,
  ground,
  centred = false,
  onChipWidth,
}: ChartTypeSelectorProps) {
  const { isDark } = useTheme();
  const { t } = useTranslation();
  const palette = isDark ? darkColors : colors;
  const fadeGround = ground ?? (isDark ? darkColors.surfaceRaised : colors.surface);
  const scroller = usePagerScrollerGesture();
  const isRTL = I18nManager.isRTL;

  // The fade says there is more to scroll to, so it is drawn only when the chips overflow.
  const [viewportWidth, setViewportWidth] = useState(0);
  const [contentWidth, setContentWidth] = useState(0);
  const onViewportLayout = useCallback(
    (event: LayoutChangeEvent) => setViewportWidth(event.nativeEvent.layout.width),
    []
  );
  const onContentSizeChange = useCallback((width: number) => setContentWidth(width), []);
  const overflows = viewportWidth > 0 && contentWidth > viewportWidth;

  const [chipWidths, setChipWidths] = useState<Record<string, number>>({});
  const onChipLayout = useCallback(
    (id: string, width: number) =>
      setChipWidths((widths) => (widths[id] === width ? widths : { ...widths, [id]: width })),
    []
  );
  const widestChip = available.reduce(
    (widest, config) => Math.max(widest, chipWidths[config.id] ?? 0),
    0
  );
  useEffect(() => {
    onChipWidth?.(widestChip);
  }, [widestChip, onChipWidth]);

  if (available.length === 0) {
    return null;
  }

  return (
    <View style={styles.frame} onLayout={onViewportLayout}>
      <GestureDetector gesture={scroller}>
        <ScrollView
          testID="chart-type-selector"
          focusable={false}
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={[CHIP_ROW, centred && styles.rowCentred]}
          onContentSizeChange={onContentSizeChange}
        >
          {available.map((config) => {
            const isSelected = selected.includes(config.id);
            // The label is always the primary text colour, and a selected chip's wash is
            // the tint step of its own stream colour, so the label stays on a ground it
            // clears. Unselected, the chip is the neutral control ground with no edge.
            const frame = streamChipFrame(
              chartStreamColour(config.stream, isDark),
              isSelected,
              palette.fillNeutral
            );
            const label = chartTypeLabel(config, t);

            return (
              // press-area: a chip drawn around a chart's own glyph and colour
              <PressTarget
                key={config.id}
                testID={`chart-type-${config.id}`}
                accessibilityRole="button"
                accessibilityLabel={label}
                accessibilityState={{ selected: isSelected }}
                style={[styles.chip, frame]}
                hitSlop={CHIP_SLOP}
                onPress={() => onToggle(config.id)}
                onLayout={(event) => onChipLayout(config.id, event.nativeEvent.layout.width)}
              >
                <View
                  testID={`chart-type-${config.id}-key`}
                  style={[
                    styles.chipKey,
                    { backgroundColor: chartStreamColour(config.stream, isDark) },
                  ]}
                />
                <Txt role="badge" dense style={{ color: palette.textPrimary }}>
                  {label}
                </Txt>
              </PressTarget>
            );
          })}
        </ScrollView>
      </GestureDetector>
      {overflows ? (
        <LinearGradient
          testID="chart-type-selector-fade"
          colors={[colorWithOpacity(fadeGround, 0), fadeGround]}
          start={{ x: isRTL ? 1 : 0, y: 0 }}
          end={{ x: isRTL ? 0 : 1, y: 0 }}
          style={styles.trailingFade}
          pointerEvents="none"
        />
      ) : null}
    </View>
  );
}

/**
 * A chip's frame. Selected, it is washed with its stream's colour at the tint
 * step and outlined in that colour. Unselected, it is the idle fill with no
 * edge. The edge keeps its width in both states, so choosing a chip does not
 * move its row.
 */
function streamChipFrame(hue: string, selected: boolean, idleFill: string): ViewStyle {
  return {
    backgroundColor: selected ? colorWithOpacity(hue, opacity.tint2) : idleFill,
    borderColor: selected ? hue : 'transparent',
    borderWidth: stroke.one,
  };
}

// The chips sit on one line, so each is drawn at its content's height and
// reaches the tap target through slop.
export const CHIP_HEIGHT = typography.label.lineHeight + 2 * spacing.xs + 2 * stroke.one;
const CHIP_SLOP = slopToMinTapTarget(CHIP_HEIGHT);

const CHIP_ROW = stackStyle({ row: true, gap: 'xsPlus' });

const styles = StyleSheet.create({
  frame: {
    flexShrink: 1,
  },
  rowCentred: {
    flexGrow: 1,
    justifyContent: 'center',
  },
  chip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    paddingHorizontal: spacing.sm,
    paddingVertical: spacing.xs,
    minHeight: CHIP_HEIGHT,
    borderRadius: layout.borderRadius,
  },
  // A short stroke of the stream's line, so the chip keys its lane as a legend does.
  chipKey: {
    width: spacing.md,
    height: stroke.two,
    borderRadius: layout.borderRadiusFull,
  },
  trailingFade: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    end: 0,
    width: spacing.lg,
  },
});
