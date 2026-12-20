import React from 'react';
import { StyleSheet, View, type LayoutChangeEvent } from 'react-native';
import { Group, LinearGradient, Path, vec } from '@shopify/react-native-skia';
import { useIsFocused } from 'expo-router';
import {
  cancelAnimation,
  Easing,
  type SharedValue,
  useDerivedValue,
  useSharedValue,
  withRepeat,
  withTiming,
} from 'react-native-reanimated';

import { useTheme } from '@/shared/app';
import { brand, colorWithOpacity, duration, ink, verdictColor } from '@/theme';
import { Icon } from './Icon';
import { Canvas } from './SkiaCanvas';
import { useReduceMotion } from './reduceMotion';

/**
 * The `trophy` glyph's outline from the icon font the app ships, flipped upright into a 426 unit
 * box. The cup's two handle holes are inner subpaths, filled even-odd.
 */
const TROPHY_PATH =
  'M341 0Q326 0 312 13.5Q298 27 298 42H128Q128 27 114 13.5Q100 0 85 0H0V192Q0 208 13 221Q26 234 42 234H89Q96 270 119 291Q145 315 192 320V364Q170 367 155 378Q143 386 136 399Q131 408 129 418L128 426H298L297 418Q295 408 290 399Q283 386 271 378Q256 367 234 364V320Q281 315 307 291Q330 270 337 234H384Q400 234 413 221Q426 208 426 192V0ZM85 192H42V42H85ZM384 192H341V42H384Z';
const BOX = 426;

/** A four-point star of radius 1 about the origin. */
const SPARKLE_PATH = 'M0 -1Q0.12 -0.12 1 0Q0.12 0.12 0 1Q-0.12 0.12 -1 0Q-0.12 -0.12 0 -1Z';

/** Where each sparkle sits on the rim, in box units, how large, and when in a pass it peaks. */
const SPARKLES = [
  { x: 40, y: 400, radius: 62, start: 0 },
  { x: 396, y: 330, radius: 50, start: 0.25 },
  { x: 300, y: 20, radius: 44, start: 0.5 },
] as const;

/** How much of a pass one sparkle takes. */
const SPARKLE_SPAN = 0.5;

/** How many times the light crosses before the trophy settles on its still gold. */
const SHINE_PASSES = 3;

/** The sweeping band's width and drop, in box units. */
const BAND_WIDTH = BOX * 0.5;
const BAND_DROP = BOX * 0.4;

/** The sparkle's scale and fade at a point in a pass: nothing at either end, full midway. */
function sparkleLevel(progress: number, start: number): number {
  'worklet';
  const local = Math.min(1, Math.max(0, (progress - start) / SPARKLE_SPAN));
  return Math.sin(Math.PI * local);
}

interface GoldTrophyProps {
  /** Drawn size in dp. */
  size: number;
  testID?: string;
}

/**
 * The new-best trophy drawn in gold on its own, with no ground behind it. A bright band crosses
 * only the metal and a few small stars flare at the rim, a few passes and then still. Gold marks
 * something new that was earned. Reduce motion draws the still gold with no band or stars, and
 * the plain gold glyph shows until the canvas has measured, so nothing blinks in. The light stops
 * while another tab is in front.
 */
export function GoldTrophy({ size, testID }: GoldTrophyProps) {
  const { isDark } = useTheme();
  const reduceMotion = useReduceMotion();
  const focused = useIsFocused();
  const [ready, setReady] = React.useState(false);
  const progress = useSharedValue(0);
  const animate = ready && focused && !reduceMotion;

  React.useEffect(() => {
    if (!animate) {
      progress.value = 0;
      return undefined;
    }
    progress.value = withRepeat(
      withTiming(1, { duration: duration.loop, easing: Easing.linear }),
      SHINE_PASSES,
      false
    );
    return () => cancelAnimation(progress);
  }, [animate, progress]);

  const metal = verdictColor('record', isDark);
  const top = isDark ? brand.goldLight : metal;
  const bottom = isDark ? brand.gold : metal;
  const glint = isDark ? ink.white : brand.goldLight;

  const bandStart = useDerivedValue(() =>
    vec(-BAND_WIDTH + progress.value * (BOX + BAND_WIDTH), 0)
  );
  const bandEnd = useDerivedValue(() => vec(progress.value * (BOX + BAND_WIDTH), BAND_DROP));

  const onLayout = (event: LayoutChangeEvent) => setReady(event.nativeEvent.layout.width > 0);
  const scale = size / BOX;

  return (
    <View style={{ width: size, height: size }} testID={testID}>
      {ready ? null : (
        <Icon
          testID={testID === undefined ? undefined : `${testID}-glyph`}
          name="trophy"
          size={size}
          color={metal}
        />
      )}
      <Canvas
        testID={testID === undefined ? undefined : `${testID}-canvas`}
        onLayout={onLayout}
        style={StyleSheet.absoluteFill}
      >
        <Group transform={[{ scale }]}>
          <Path path={TROPHY_PATH} fillType="evenOdd">
            <LinearGradient start={vec(0, BOX)} end={vec(0, 0)} colors={[bottom, top]} />
          </Path>
          {animate ? (
            <Path path={TROPHY_PATH} fillType="evenOdd">
              <LinearGradient
                start={bandStart}
                end={bandEnd}
                colors={[
                  colorWithOpacity(glint, 0),
                  colorWithOpacity(glint, 0.85),
                  colorWithOpacity(glint, 0),
                ]}
                positions={[0, 0.5, 1]}
              />
            </Path>
          ) : null}
          {animate
            ? SPARKLES.map((sparkle, index) => (
                <Sparkle key={index} {...sparkle} color={glint} progress={progress} />
              ))
            : null}
        </Group>
      </Canvas>
    </View>
  );
}

function Sparkle({
  x,
  y,
  radius,
  start,
  color,
  progress,
}: {
  x: number;
  y: number;
  radius: number;
  start: number;
  color: string;
  progress: SharedValue<number>;
}) {
  const level = useDerivedValue(() => sparkleLevel(progress.value, start));
  const transform = useDerivedValue(() => [
    { translateX: x },
    { translateY: y },
    { scale: Math.max(level.value * radius, 0.001) },
  ]);
  return (
    <Group transform={transform} opacity={level}>
      <Path path={SPARKLE_PATH} color={color} />
    </Group>
  );
}
