import React, { useState } from 'react';
import {
  I18nManager,
  ScrollView,
  StyleSheet,
  View,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { LinearGradient } from 'expo-linear-gradient';
import {
  colors,
  colorWithOpacity,
  controlHeight,
  darkColors,
  spacing,
  slopToMinTapTarget,
} from '@/theme';
import { useTheme } from '@/shared/app';
import { chipRowFades } from './chipRowFade';

interface SportChipRowProps {
  children?: React.ReactNode;
  style?: StyleProp<ViewStyle>;
  /** The colour behind the row, which the edge fades blend into. Defaults to the page surface. */
  ground?: string;
}

/** A horizontally scrolling row of chips, with edge fades where more lie out of view. */
export function SportChipRow(props: SportChipRowProps) {
  const { children, style, ground } = props;
  const { isDark } = useTheme();
  const [measure, setMeasure] = useState({ contentWidth: 0, viewportWidth: 0, offset: 0 });
  const fades = chipRowFades(measure);
  const fadeGround = ground ?? (isDark ? darkColors.surfacePage : colors.surfacePage);
  const isRTL = I18nManager.isRTL;
  const onScroll = (event: NativeSyntheticEvent<NativeScrollEvent>) => {
    const { contentOffset, contentSize, layoutMeasurement } = event.nativeEvent;
    setMeasure({
      contentWidth: contentSize.width,
      viewportWidth: layoutMeasurement.width,
      offset: contentOffset.x,
    });
  };
  return (
    <View style={[styles.scroller, style]}>
      <ScrollView
        horizontal
        focusable={false}
        showsHorizontalScrollIndicator={false}
        keyboardShouldPersistTaps="handled"
        scrollEventThrottle={32}
        onScroll={onScroll}
        onLayout={(event) =>
          setMeasure((m) => ({ ...m, viewportWidth: event.nativeEvent.layout.width }))
        }
        onContentSizeChange={(width) => setMeasure((m) => ({ ...m, contentWidth: width }))}
        contentContainerStyle={styles.row}
      >
        {children}
      </ScrollView>
      {fades.start ? (
        <LinearGradient
          testID="chip-row-fade-start"
          colors={[fadeGround, colorWithOpacity(fadeGround, 0)]}
          start={{ x: isRTL ? 1 : 0, y: 0 }}
          end={{ x: isRTL ? 0 : 1, y: 0 }}
          style={[styles.fade, styles.fadeStart]}
          pointerEvents="none"
        />
      ) : null}
      {fades.end ? (
        <LinearGradient
          testID="chip-row-fade-end"
          colors={[colorWithOpacity(fadeGround, 0), fadeGround]}
          start={{ x: isRTL ? 1 : 0, y: 0 }}
          end={{ x: isRTL ? 0 : 1, y: 0 }}
          style={[styles.fade, styles.fadeEnd]}
          pointerEvents="none"
        />
      ) : null}
    </View>
  );
}

// A horizontal scroller clips its children, so the row is as tall as the chips'
// tap targets rather than their drawn height, or the slop above and below would
// fall outside it and take no touch.
const rowInset = Math.max(spacing.xs, slopToMinTapTarget(controlHeight.chip).top);

const styles = StyleSheet.create({
  scroller: { flexGrow: 0 },
  fade: { position: 'absolute', top: 0, bottom: 0, width: spacing.lg },
  fadeStart: { start: 0 },
  fadeEnd: { end: 0 },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingVertical: rowInset },
});
