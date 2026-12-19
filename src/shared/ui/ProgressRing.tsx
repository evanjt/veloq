/**
 * A ring filled to a share of its circle, clockwise from the top, over the
 * track: the arc in the given colour, the rest in the track colour. A full
 * ring in a state's colour is the same ring at a share of one.
 */

import React from 'react';
import { StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import Svg, { Circle } from 'react-native-svg';

import { useTheme } from '@/shared/app';
import { colors, darkColors, stroke } from '@/theme';

interface ProgressRingProps {
  /** The ring's outer diameter. */
  size: number;
  /** The share drawn, 0 to 1. */
  fraction: number;
  /** The arc's colour. */
  color: string;
  style?: StyleProp<ViewStyle>;
  /** Names the ring; its arc is `${testID}-arc`. */
  testID?: string;
}

export function ProgressRing({ size, fraction, color, style, testID }: ProgressRingProps) {
  const { isDark } = useTheme();
  const palette = isDark ? darkColors : colors;
  const width = stroke.two;
  const centre = size / 2;
  const radius = (size - width) / 2;
  const circumference = 2 * Math.PI * radius;
  const drawn = Math.min(1, Math.max(0, fraction)) * circumference;

  return (
    <View testID={testID} pointerEvents="none" style={[{ width: size, height: size }, style]}>
      <Svg width={size} height={size} style={styles.fromTop}>
        <Circle
          cx={centre}
          cy={centre}
          r={radius}
          stroke={palette.track}
          strokeWidth={width}
          fill="none"
        />
        <Circle
          {...(testID === undefined ? {} : { testID: `${testID}-arc` })}
          cx={centre}
          cy={centre}
          r={radius}
          stroke={color}
          strokeWidth={width}
          strokeDasharray={`${drawn} ${circumference}`}
          fill="none"
        />
      </Svg>
    </View>
  );
}

const styles = StyleSheet.create({
  /** The arc starts at the top rather than at three o'clock. */
  fromTop: { transform: [{ rotate: '-90deg' }] },
});
