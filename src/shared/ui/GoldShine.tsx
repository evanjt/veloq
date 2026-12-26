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

import { LinearGradient } from 'expo-linear-gradient';

import { useTheme } from '@/shared/app';
import { colorWithOpacity, duration, easing, ink, layout, opacity, trophyMetal } from '@/theme';
import { useReduceMotion } from './reduceMotion';

/** How many times the shine passes before it settles on the static gold. */
const SHINE_PASSES = 3;

/** The sweeping band's width, as a fraction of what it crosses. */
const BAND_FRACTION = 0.5;

/** The ink that holds contrast on the trophy's metal: white on the dark gold, black on the bright. */
export function goldShineInk(isDark: boolean): string {
  return isDark ? ink.black : ink.white;
}

interface GoldShineProps {
  children: React.ReactNode;
  style?: StyleProp<ViewStyle>;
  testID?: string;
}

/**
 * The trophy's metal behind what it wraps, with a bright glint that sweeps across it. Gold marks
 * an achievement, so it is for something new that was earned. The glint passes a few times and
 * stops, since a loop that shows no progress does not run on. With reduce motion on there is
 * no sweep: the still gold stays. What it wraps takes `goldShineInk`.
 */
export function GoldShine({ children, style, testID }: GoldShineProps) {
  const { isDark } = useTheme();
  const metal = trophyMetal(isDark);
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
    <View testID={testID} onLayout={onLayout} style={[styles.ground, style]}>
      <LinearGradient
        colors={[metal.top, metal.bottom]}
        style={StyleSheet.absoluteFill}
        pointerEvents="none"
      />
      {children}
      {reduceMotion ? null : (
        <Animated.View
          testID={testID === undefined ? undefined : `${testID}-sweep`}
          pointerEvents="none"
          style={[
            styles.band,
            { width: bandWidth, backgroundColor: colorWithOpacity(metal.glint, opacity.strong) },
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
