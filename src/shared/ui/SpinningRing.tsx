/**
 * A ring that turns slowly for work whose length is not known: the on colour's
 * arc over the track. Under reduce motion it holds still.
 */

import React, { useEffect } from 'react';
import { StyleSheet, type StyleProp, type ViewStyle } from 'react-native';
import Animated, {
  cancelAnimation,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withTiming,
} from 'react-native-reanimated';

import { useTheme } from '@/shared/app';
import { colors, darkColors, duration, easing, stroke } from '@/theme';
import { useReduceMotion } from './reduceMotion';

interface SpinningRingProps {
  /** The ring's outer diameter. */
  size: number;
  style?: StyleProp<ViewStyle>;
  testID?: string;
}

export function SpinningRing({ size, style, testID }: SpinningRingProps) {
  const { isDark } = useTheme();
  const palette = isDark ? darkColors : colors;
  const reduceMotion = useReduceMotion();
  const turn = useSharedValue(0);

  useEffect(() => {
    if (reduceMotion) {
      cancelAnimation(turn);
      turn.value = 0;
      return undefined;
    }
    turn.value = withRepeat(
      withTiming(1, { duration: duration.loop, easing: easing.linear }),
      -1,
      false
    );
    return () => cancelAnimation(turn);
  }, [reduceMotion, turn]);

  const spin = useAnimatedStyle(() => ({ transform: [{ rotate: `${turn.value * 360}deg` }] }));

  return (
    <Animated.View
      testID={testID}
      pointerEvents="none"
      style={[
        styles.ring,
        { width: size, height: size, borderRadius: size },
        { borderTopColor: palette.controlOn, borderColor: palette.track },
        style,
        spin,
      ]}
    />
  );
}

const styles = StyleSheet.create({
  ring: { borderWidth: stroke.two },
});
