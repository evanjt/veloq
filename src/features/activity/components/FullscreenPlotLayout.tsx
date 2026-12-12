import React, { useState, useCallback } from 'react';
import { View, ScrollView, StyleSheet, type LayoutChangeEvent } from 'react-native';
import { useSafeAreaFrame, useSafeAreaInsets } from 'react-native-safe-area-context';
import { IconButton } from '@/shared/ui';
import { Icon } from '@/shared/ui/Icon';
import { colors, darkColors, iconSize, layers, opacity, spacing, controlHeight } from '@/theme';
import { fullscreenPlotFrame } from '@/features/activity/lib/fullscreenPlotFrame';

/**
 * The full-screen plot's chrome and plot, laid out from the insets of the
 * full-screen window itself. Read here, under the Modal's own provider, they
 * belong to the Modal's window, which on Android is a separate dialog, and they
 * follow its rotation rather than the portrait screen behind it.
 */
export function FullscreenPlotLayout({
  isDark,
  closeLabel,
  onClose,
  controls,
  renderPlot,
}: {
  isDark: boolean;
  closeLabel: string;
  onClose: () => void;
  controls: React.ReactNode;
  renderPlot: (plotHeight: number) => React.ReactNode;
}) {
  const insets = useSafeAreaInsets();
  const { height: frameHeight } = useSafeAreaFrame();
  // The plot waits for the controls row to be measured: its height grows when
  // the chips wrap under a larger text size, and that height is the plot's.
  const [chromeHeight, setChromeHeight] = useState<number | null>(null);
  const frame = fullscreenPlotFrame(insets, frameHeight, chromeHeight ?? 0);
  const onControlsLayout = useCallback(
    (event: LayoutChangeEvent) => setChromeHeight(event.nativeEvent.layout.height),
    []
  );

  return (
    <View
      style={[
        styles.fullscreenContainer,
        isDark && styles.fullscreenContainerDark,
        {
          paddingTop: frame.padding.top,
          paddingRight: frame.padding.right,
          paddingBottom: frame.padding.bottom,
          paddingLeft: frame.padding.left,
        },
      ]}
    >
      <IconButton
        accessibilityLabel={closeLabel}
        style={[styles.fullscreenCloseButton, frame.closeButton]}
        onPress={onClose}
      >
        <Icon
          name="close"
          size={iconSize.lg}
          color={isDark ? colors.textOnFill : colors.textPrimary}
        />
      </IconButton>

      <View
        testID="fullscreen-chart-controls"
        style={styles.fullscreenControls}
        onLayout={onControlsLayout}
      >
        {controls}
      </View>

      {chromeHeight !== null && (
        // The lanes share the plot height down to a floor each, so many of
        // them in landscape scroll rather than clip.
        // sheet-scroll-exempt: the full-window modal is a window of its own, not the sheet's body.
        <ScrollView
          style={styles.fullscreenChartWrapper}
          contentContainerStyle={styles.fullscreenChartContent}
          showsVerticalScrollIndicator={false}
        >
          {renderPlot(frame.plotHeight)}
        </ScrollView>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  fullscreenContainer: {
    flex: 1,
    backgroundColor: colors.surface,
  },
  fullscreenContainerDark: {
    backgroundColor: darkColors.surface,
  },
  fullscreenCloseButton: {
    position: 'absolute',
    backgroundColor: opacity.overlay.medium,
    zIndex: layers.raised,
  },
  fullscreenControls: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: controlHeight.button,
    // Clears the close button on both sides, so the chips stay centred.
    paddingHorizontal: controlHeight.button + spacing.sm,
    paddingBottom: spacing.xs,
  },
  fullscreenChartWrapper: {
    flex: 1,
  },
  fullscreenChartContent: {
    flexGrow: 1,
    justifyContent: 'center',
  },
});
