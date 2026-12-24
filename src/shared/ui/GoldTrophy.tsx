import React from 'react';
import {
  StyleSheet,
  View,
  type LayoutChangeEvent,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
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
import { colorWithOpacity, duration, iconSize, opacity, trophyMetal } from '@/theme';
import { Icon, hiddenFromScreenReader } from './Icon';
import {
  BAND_DROP,
  BAND_WIDTH,
  SPARKLE_PATH,
  SPARKLES,
  TROPHY_BOX,
  TROPHY_PATH,
  sparkleLevel,
} from './goldTrophyShape';
import { Canvas } from './SkiaCanvas';
import { useReduceMotion } from './reduceMotion';

/** How many times the light crosses before the trophy settles on its still gold. */
const SHINE_PASSES = 3;

interface GoldTrophyProps {
  /** Drawn size in dp. */
  size: number;
  /** Shining, the default, plays the light; false draws the still gold glyph and no canvas. */
  shine?: boolean | undefined;
  /** What the mark says. Without it the mark is hidden from the reader, for a caller that speaks for it. */
  label?: string | undefined;
  testID?: string;
  /** Spacing around the mark. The mark keeps its own size whatever the style gives it. */
  style?: StyleProp<ViewStyle>;
}

/**
 * The one gold PR mark. Shining, a bright band crosses only the metal and a few small stars flare
 * at the rim, a few passes and then still; below `iconSize.md` the stars are too small to read
 * and only the band plays. Still, it is the plain gold glyph with no canvas. Gold marks something
 * new that was earned. Reduce motion draws the still gold with no band or stars, and the plain
 * gold glyph shows until the canvas has measured, so nothing blinks in. The light stops while
 * another tab is in front.
 */
export function GoldTrophy({ size, shine = true, label, testID, style }: GoldTrophyProps) {
  const speech =
    label === undefined
      ? hiddenFromScreenReader
      : ({ accessible: true, accessibilityRole: 'image', accessibilityLabel: label } as const);
  return (
    <View style={[{ width: size, height: size }, style]} testID={testID} {...speech}>
      {shine ? (
        <ShiningTrophy size={size} testID={testID} />
      ) : (
        <StillTrophy size={size} testID={testID} />
      )}
    </View>
  );
}

function StillTrophy({ size, testID }: { size: number; testID: string | undefined }) {
  const { isDark } = useTheme();
  return (
    <Icon
      testID={testID === undefined ? undefined : `${testID}-glyph`}
      name="trophy"
      size={size}
      color={trophyMetal(isDark).top}
    />
  );
}

function ShiningTrophy({ size, testID }: { size: number; testID: string | undefined }) {
  const { isDark } = useTheme();
  const reduceMotion = useReduceMotion();
  const focused = useIsFocused();
  const [ready, setReady] = React.useState(false);
  const progress = useSharedValue(0);
  const animate = ready && focused && !reduceMotion;
  const stars = animate && size >= iconSize.md;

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

  const { top, bottom, glint } = trophyMetal(isDark);

  const bandStart = useDerivedValue(() =>
    vec(-BAND_WIDTH + progress.value * (TROPHY_BOX + BAND_WIDTH), 0)
  );
  const bandEnd = useDerivedValue(() => vec(progress.value * (TROPHY_BOX + BAND_WIDTH), BAND_DROP));

  const onLayout = (event: LayoutChangeEvent) => setReady(event.nativeEvent.layout.width > 0);
  const scale = size / TROPHY_BOX;

  return (
    <>
      {ready ? null : (
        <Icon
          testID={testID === undefined ? undefined : `${testID}-glyph`}
          name="trophy"
          size={size}
          color={top}
        />
      )}
      <Canvas
        testID={testID === undefined ? undefined : `${testID}-canvas`}
        onLayout={onLayout}
        style={StyleSheet.absoluteFill}
      >
        <Group transform={[{ scale }]}>
          <Path path={TROPHY_PATH} fillType="evenOdd">
            <LinearGradient start={vec(0, TROPHY_BOX)} end={vec(0, 0)} colors={[bottom, top]} />
          </Path>
          {animate ? (
            <Path path={TROPHY_PATH} fillType="evenOdd">
              <LinearGradient
                start={bandStart}
                end={bandEnd}
                colors={[
                  colorWithOpacity(glint, 0),
                  colorWithOpacity(glint, opacity.strong),
                  colorWithOpacity(glint, 0),
                ]}
                positions={[0, 0.5, 1]}
              />
            </Path>
          ) : null}
          {stars
            ? SPARKLES.map((sparkle, index) => (
                <Sparkle key={index} {...sparkle} color={glint} progress={progress} />
              ))
            : null}
        </Group>
      </Canvas>
    </>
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
