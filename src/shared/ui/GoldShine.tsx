import React from 'react';
import {
  StyleSheet,
  View,
  type LayoutChangeEvent,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import Animated, {
  cancelAnimation,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withTiming,
} from 'react-native-reanimated';

import { useTheme } from '@/shared/app';
import { brand, colorWithOpacity, duration, easing, layout, opacity, verdictFill } from '@/theme';
import { useReduceMotion } from './reduceMotion';

/** How many times the shine passes before it settles on the static gold. */
const SHINE_PASSES = 3;

/** The sweeping band's width, as a fraction of what it crosses. */
const BAND_FRACTION = 0.5;

interface GoldShineProps {
  children: React.ReactNode;
  style?: StyleProp<ViewStyle>;
  testID?: string;
}

/**
 * A gold wash behind what it wraps, with a lighter band that sweeps across it. Gold marks an
 * achievement, so it is for something new that was earned. The band passes a few times and
 * stops, since a loop that shows no progress does not run on. With reduce motion on there is
 * no sweep: the wash stays, still.
 */
export function GoldShine({ children, style, testID }: GoldShineProps) {
  const { isDark } = useTheme();
  const reduceMotion = useReduceMotion();
  const [width, setWidth] = React.useState(0);
  const progress = useSharedValue(0);

  React.useEffect(() => {
    if (reduceMotion || width === 0) {
      progress.value = 0;
      return undefined;
    }
    progress.value = withRepeat(
      withTiming(1, { duration: duration.loop, easing: easing.linear }),
      SHINE_PASSES,
      false
    );
    return () => cancelAnimation(progress);
  }, [reduceMotion, width, progress]);

  const bandWidth = width * BAND_FRACTION;
  const sweep = useAnimatedStyle(() => ({
    transform: [{ translateX: -bandWidth + progress.value * (width + bandWidth) }],
  }));

  const onLayout = (event: LayoutChangeEvent) => setWidth(event.nativeEvent.layout.width);

  return (
    <View
      testID={testID}
      onLayout={onLayout}
      style={[styles.ground, { backgroundColor: verdictFill('record', isDark) }, style]}
    >
      {children}
      {reduceMotion ? null : (
        <Animated.View
          testID={testID === undefined ? undefined : `${testID}-sweep`}
          pointerEvents="none"
          style={[
            styles.band,
            { width: bandWidth, backgroundColor: colorWithOpacity(brand.goldLight, opacity.tint4) },
            sweep,
          ]}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  ground: {
    overflow: 'hidden',
    borderRadius: layout.borderRadiusMd,
    alignItems: 'center',
    justifyContent: 'center',
  },
  band: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    left: 0,
  },
});
