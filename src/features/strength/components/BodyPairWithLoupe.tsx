import React, { useMemo, useState, useCallback, useEffect, useRef } from 'react';
import { View, StyleSheet, type AccessibilityActionEvent } from 'react-native';
import { GestureDetector, Gesture } from 'react-native-gesture-handler';
import Animated, {
  useSharedValue,
  useAnimatedStyle,
  withTiming,
  runOnJS,
} from 'react-native-reanimated';
import Body, { type ExtendedBodyPart } from 'react-native-body-highlighter';

import {
  bodyDiagram,
  colors,
  darkColors,
  duration,
  layers,
  layout,
  loupeChrome,
  stroke,
  sizes,
} from '@/theme';
import { useTheme } from '@/shared/app';

import {
  BODY_INTRINSIC_H,
  BODY_INTRINSIC_W,
  bodyPairLayout,
  viewBoxStroke,
} from '../lib/bodyScale';
import { BODY_PARTS } from '../lib/bodyPaths.generated';
import { findMuscleAtPoint } from '../lib/polygons';
import { PREVIEW_HOLD_MS } from '@/shared/ui/holdDurations';
import * as haptics from '@/shared/ui/haptics';
import { useGestureCallback } from '@/shared/ui/useGestureCallback';

const LOUPE_SIZE = 90;
const LOUPE_OFFSET_Y = -100;
const LOUPE_SCALE = 2.5;

/** The loupe's fade out, and so how long its bodies outlive the scrub. */
const LOUPE_FADE_MS = duration.instant;

interface BodyPairWithLoupeProps {
  data: readonly ExtendedBodyPart[];
  /** The muscle drawn with the selection stroke. Kept out of `data` so a scrub does not rebuild it. */
  selectedSlug?: string | null | undefined;
  gender: 'male' | 'female';
  /** The largest scale the figures are drawn at; a narrower row draws them smaller. */
  maxScale: number;
  colors: readonly string[];
  onMuscleTap?: ((slug: string) => void) | undefined;
  onMuscleScrub?: ((slug: string) => void) | undefined;
  tappableSlugs?: Set<string> | undefined;
  gap?: number | undefined;
  centerContent?: React.ReactNode | undefined;
  centerWidth?: number | undefined;
  /** What a screen reader calls the pair, which it adjusts through the trained muscles. */
  accessibilityLabel?: string | undefined;
  /** The selected muscle and its figures, read as the adjustable's value. */
  accessibilityValueText?: string | undefined;
}

const STEP_ACTIONS = [{ name: 'increment' }, { name: 'decrement' }];

/**
 * The muscle a screen reader's step lands on, in the order the read gave them.
 * With none selected an increment starts at the first and a decrement at the
 * last. It holds at either end, because selecting the same muscle again clears it.
 */
function steppedMuscle(
  order: readonly string[],
  selected: string | null | undefined,
  step: 'increment' | 'decrement'
): string | null {
  const at = selected == null ? -1 : order.indexOf(selected);
  if (at === -1) return (step === 'increment' ? order[0] : order[order.length - 1]) ?? null;
  return order[step === 'increment' ? at + 1 : at - 1] ?? null;
}

export const BodyPairWithLoupe = React.memo(function BodyPairWithLoupe({
  data: baseData,
  selectedSlug,
  gender,
  maxScale,
  colors,
  onMuscleTap,
  onMuscleScrub,
  tappableSlugs,
  gap = 0,
  centerContent,
  centerWidth = 0,
  accessibilityLabel,
  accessibilityValueText,
}: BodyPairWithLoupeProps) {
  const { isDark } = useTheme();
  const [layoutSize, setLayoutSize] = useState<{ width: number; height: number } | null>(null);
  const lastScrubSlug = useRef<string | null>(null);
  // The loupe's two bodies are drawn two and a half times larger than the pair
  // on screen, so they are mounted for the scrub and not for the life of the
  // tab. Opacity alone left them laid out and composited behind a clip nobody
  // was looking through.
  const [scrubbing, setScrubbing] = useState(false);
  const fadeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const showLoupe = useCallback(() => {
    haptics.light();
    if (fadeTimer.current) clearTimeout(fadeTimer.current);
    fadeTimer.current = null;
    setScrubbing(true);
  }, []);
  const showLoupeOnJS = useGestureCallback(showLoupe);

  // Kept until the fade has run, so the loupe still goes out rather than
  // vanishing on the frame the finger lifts.
  const hideLoupe = useCallback(() => {
    if (fadeTimer.current) clearTimeout(fadeTimer.current);
    fadeTimer.current = setTimeout(() => {
      fadeTimer.current = null;
      setScrubbing(false);
    }, LOUPE_FADE_MS);
  }, []);

  useEffect(
    () => () => {
      if (fadeTimer.current) clearTimeout(fadeTimer.current);
    },
    []
  );

  const handleLayout = useCallback(
    (e: { nativeEvent: { layout: { width: number; height: number } } }) => {
      setLayoutSize({
        width: e.nativeEvent.layout.width,
        height: e.nativeEvent.layout.height,
      });
    },
    []
  );

  const loupeX = useSharedValue(0);
  const loupeY = useSharedValue(0);
  const loupeOpacity = useSharedValue(0);
  const loupeSide = useSharedValue(0);
  const bodyOffsetX = useSharedValue(0);
  const bodyOffsetY = useSharedValue(0);

  const scrubCallback = onMuscleScrub ?? onMuscleTap;

  // Sizes. Until the row is measured the figures take the largest scale.
  const { scale, stackCenter } = layoutSize
    ? centerContent
      ? bodyPairLayout(layoutSize.width, centerWidth, maxScale)
      : bodyPairLayout(layoutSize.width - gap, 0, maxScale)
    : { scale: maxScale, stackCenter: false };
  const totalGap = centerContent ? (stackCenter ? 0 : centerWidth) : gap;
  const bodyPixelW = BODY_INTRINSIC_W * scale;
  const bodyPixelH = BODY_INTRINSIC_H * scale;
  // The loupe renders the body at a larger scale directly (no CSS transform)
  const loupeScale = scale * LOUPE_SCALE;

  const roles = bodyDiagram[isDark ? 'dark' : 'light'];
  const selectedStroke = roles.selectedStroke;
  // Untrained muscles take the figure's track outline through Body's default
  // stroke, so a trained one sets its own stroke to none and only its fill shows.
  const drawnParts = useMemo(
    () => baseData.map((part) => ({ ...part, styles: { stroke: 'none', ...part.styles } })),
    [baseData]
  );
  // Each part's selected form is made once per data and theme, so a scrub step hands
  // Body the same objects for every part whose stroke did not change.
  const selectedParts = useMemo(
    () =>
      new Map(
        drawnParts.map((part) => [
          part.slug,
          {
            ...part,
            styles: {
              ...part.styles,
              stroke: selectedStroke,
              strokeWidth: viewBoxStroke(stroke.two, scale),
            },
          },
        ])
      ),
    [drawnParts, selectedStroke, scale]
  );
  // The library paints a part the data does not name in the colour its drawing carries,
  // whatever default fill it is given, so each such part is handed in with the fill itself.
  const untrainedParts = useMemo(() => {
    const named = new Set(baseData.map((part) => part.slug));
    const slugs = new Set<string>();
    for (const side of ['front', 'back'] as const)
      for (const part of BODY_PARTS[gender][side]) if (part.slug) slugs.add(part.slug);
    return [...slugs]
      .filter((slug) => !named.has(slug as ExtendedBodyPart['slug']))
      .map((slug) => ({ slug, styles: { fill: roles.untrained } }) as ExtendedBodyPart);
  }, [baseData, gender, roles.untrained]);
  const data = useMemo(
    () => [
      ...(selectedSlug == null
        ? drawnParts
        : drawnParts.map((part) =>
            part.slug === selectedSlug ? (selectedParts.get(part.slug) ?? part) : part
          )),
      ...untrainedParts,
    ],
    [drawnParts, selectedSlug, selectedParts, untrainedParts]
  );
  const untrained = {
    defaultFill: roles.untrained,
    defaultStroke: roles.untrainedStroke,
    defaultStrokeWidth: viewBoxStroke(stroke.one, scale),
    border: roles.untrainedStroke,
  };

  // Convert touch coordinates to normalised SVG space (0-1) and find muscle
  const touchToMuscle = useCallback(
    (x: number, y: number): string | null => {
      if (!layoutSize || !tappableSlugs || tappableSlugs.size === 0) return null;
      const bodyW = (layoutSize.width - totalGap) / 2;
      const midpoint = bodyW + totalGap / 2;
      const side: 'front' | 'back' = x < midpoint ? 'front' : 'back';
      const localX = side === 'front' ? x : x - bodyW - totalGap;
      // SVG centering within flex container
      const padX = (bodyW - bodyPixelW) / 2;
      // Normalised 0-1 coordinates within the SVG viewBox
      const nx = (localX - padX) / bodyPixelW;
      const ny = y / bodyPixelH;
      return findMuscleAtPoint(nx, ny, side, tappableSlugs, gender);
    },
    [layoutSize, tappableSlugs, totalGap, bodyPixelW, bodyPixelH, gender]
  );

  const handleScrubUpdate = useCallback(
    (x: number, y: number) => {
      if (!scrubCallback) return;
      const slug = touchToMuscle(x, y);
      if (slug && slug !== lastScrubSlug.current) {
        lastScrubSlug.current = slug;
        scrubCallback(slug);
      }
    },
    [touchToMuscle, scrubCallback]
  );
  const scrubUpdateOnJS = useGestureCallback(handleScrubUpdate);

  const handleScrubEnd = useCallback(() => {
    lastScrubSlug.current = null;
    hideLoupe();
  }, [hideLoupe]);
  const scrubEndOnJS = useGestureCallback(handleScrubEnd);

  const handleTap = useCallback(
    (x: number, y: number) => {
      if (!onMuscleTap) return;
      const slug = touchToMuscle(x, y);
      if (slug) onMuscleTap(slug);
    },
    [touchToMuscle, onMuscleTap]
  );
  const tapOnJS = useGestureCallback(handleTap);

  const updateLoupePosition = (x: number, y: number) => {
    'worklet';
    loupeX.value = x;
    loupeY.value = y;
    if (layoutSize) {
      const bodyW = (layoutSize.width - totalGap) / 2;
      const midpoint = bodyW + totalGap / 2;
      const isBack = x >= midpoint;
      loupeSide.value = isBack ? 1 : 0;

      // Touch position relative to the body's flex container
      const localX = isBack ? x - bodyW - totalGap : x;
      // The body SVG is centered in its flex container
      const svgPadX = (bodyW - bodyPixelW) / 2;
      // Touch position on the SVG in SVG-local pixels
      const svgX = localX - svgPadX;
      const svgY = y;

      // The loupe renders at loupeScale (= scale * LOUPE_SCALE)
      // So svgX maps to svgX * (LOUPE_SCALE) in the loupe body
      // (because the loupe body is loupeScale/scale = LOUPE_SCALE times bigger)
      // We want this point at the center of the loupe clip (LOUPE_SIZE/2)
      bodyOffsetX.value = LOUPE_SIZE / 2 - svgX * LOUPE_SCALE;
      bodyOffsetY.value = LOUPE_SIZE / 2 - svgY * LOUPE_SCALE;
    }
  };

  const handleStep = useCallback(
    (event: AccessibilityActionEvent) => {
      const step = event.nativeEvent.actionName;
      if (!onMuscleTap || !tappableSlugs || (step !== 'increment' && step !== 'decrement')) return;
      const slug = steppedMuscle([...tappableSlugs], selectedSlug, step);
      if (slug) onMuscleTap(slug);
    },
    [onMuscleTap, tappableSlugs, selectedSlug]
  );
  const adjustable = !!(onMuscleTap && tappableSlugs && tappableSlugs.size > 0);

  const tapGesture = Gesture.Tap()
    .onEnd((e) => {
      'worklet';
      runOnJS(tapOnJS)(e.x, e.y);
    })
    .enabled(!!(onMuscleTap && tappableSlugs && tappableSlugs.size > 0));

  const scrubEnabled = !!(scrubCallback && tappableSlugs && tappableSlugs.size > 0);

  // LongPress gates activation - ScrollView can claim touch before this fires
  const longPressGesture = Gesture.LongPress()
    .minDuration(PREVIEW_HOLD_MS)
    .enabled(scrubEnabled)
    .onStart((e) => {
      'worklet';
      loupeOpacity.value = withTiming(1, { duration: LOUPE_FADE_MS });
      runOnJS(showLoupeOnJS)();
      updateLoupePosition(e.x, e.y);
      runOnJS(scrubUpdateOnJS)(e.x, e.y);
    })
    .shouldCancelWhenOutside(false);

  // Pan with manual activation - only activates after long-press shows loupe
  const panGesture = Gesture.Pan()
    .manualActivation(true)
    .enabled(scrubEnabled)
    .onTouchesMove((_, manager) => {
      'worklet';
      if (loupeOpacity.value > 0) {
        manager.activate();
      }
    })
    .onUpdate((e) => {
      'worklet';
      updateLoupePosition(e.x, e.y);
      runOnJS(scrubUpdateOnJS)(e.x, e.y);
    })
    .onEnd(() => {
      'worklet';
      loupeOpacity.value = withTiming(0, { duration: LOUPE_FADE_MS });
      runOnJS(scrubEndOnJS)();
    })
    .onFinalize(() => {
      'worklet';
      loupeOpacity.value = withTiming(0, { duration: LOUPE_FADE_MS });
      runOnJS(scrubEndOnJS)();
    });

  const scrubGesture = Gesture.Simultaneous(longPressGesture, panGesture);
  const composedGesture = Gesture.Exclusive(scrubGesture, tapGesture);

  const loupeContainerStyle = useAnimatedStyle(() => {
    'worklet';
    return {
      opacity: loupeOpacity.value,
      transform: [
        { translateX: loupeX.value - LOUPE_SIZE / 2 },
        { translateY: loupeY.value + LOUPE_OFFSET_Y },
      ],
    };
  });

  // Loupe bodies use only translate (no scale transform - body is rendered at loupeScale directly)
  const loupeFrontStyle = useAnimatedStyle(() => {
    'worklet';
    return {
      opacity: loupeSide.value === 0 ? 1 : 0,
      transform: [{ translateX: bodyOffsetX.value }, { translateY: bodyOffsetY.value }],
    };
  });

  const loupeBackStyle = useAnimatedStyle(() => {
    'worklet';
    return {
      opacity: loupeSide.value === 1 ? 1 : 0,
      transform: [{ translateX: bodyOffsetX.value }, { translateY: bodyOffsetY.value }],
    };
  });

  const pair = (
    <GestureDetector gesture={composedGesture}>
      <Animated.View style={styles.gestureWrapper}>
        {/* The drawing is reached by touch at coordinates, so a screen reader
            gets one element that steps through the muscles instead. It sits
            over the pair without taking a touch. */}
        {adjustable ? (
          <View
            testID="body-pair-adjustable"
            style={StyleSheet.absoluteFill}
            pointerEvents="none"
            accessible
            accessibilityRole="adjustable"
            accessibilityLabel={accessibilityLabel}
            accessibilityValue={
              accessibilityValueText ? { text: accessibilityValueText } : undefined
            }
            accessibilityActions={STEP_ACTIONS}
            onAccessibilityAction={handleStep}
          />
        ) : null}
        <View onLayout={handleLayout} style={styles.row}>
          <View style={styles.bodyView}>
            <Body
              data={data}
              gender={gender}
              side="front"
              scale={scale}
              colors={colors}
              {...untrained}
            />
          </View>

          {!stackCenter && centerContent ? <View style={{ width: centerWidth }} /> : null}
          {!centerContent && gap > 0 && <View style={{ width: gap }} />}

          <View style={styles.bodyView}>
            <Body
              data={data}
              gender={gender}
              side="back"
              scale={scale}
              colors={colors}
              {...untrained}
            />
          </View>

          {/* Magnifying loupe - bodies rendered at larger scale, no CSS scale transform */}
          {scrubbing ? (
            <Animated.View
              style={[styles.loupeContainer, loupeContainerStyle]}
              pointerEvents="none"
            >
              <View
                style={[
                  styles.loupeClip,
                  { borderColor: roles.primary },
                  isDark && styles.loupeClipDark,
                ]}
              >
                <Animated.View style={[styles.loupeBody, loupeFrontStyle]}>
                  <Body
                    data={data}
                    gender={gender}
                    side="front"
                    scale={loupeScale}
                    colors={colors}
                    {...untrained}
                  />
                </Animated.View>
                <Animated.View style={[styles.loupeBody, loupeBackStyle]}>
                  <Body
                    data={data}
                    gender={gender}
                    side="back"
                    scale={loupeScale}
                    colors={colors}
                    {...untrained}
                  />
                </Animated.View>
                <View style={styles.loupeCrosshair} />
              </View>
            </Animated.View>
          ) : null}
        </View>
      </Animated.View>
    </GestureDetector>
  );

  if (!stackCenter) {
    if (!centerContent) return pair;
    // The column is drawn over the gap the row leaves, outside the detector, so a
    // control in it takes its own press rather than the figures' tap gesture.
    return (
      <View style={styles.pairWithCentre}>
        {pair}
        <View style={styles.centreOverlay} pointerEvents="box-none">
          {centerContent}
        </View>
      </View>
    );
  }
  return (
    <View>
      {pair}
      {centerContent}
    </View>
  );
});

const styles = StyleSheet.create({
  pairWithCentre: {
    position: 'relative',
  },
  centreOverlay: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    alignItems: 'center',
    justifyContent: 'flex-start',
  },
  gestureWrapper: {
    width: '100%',
  },
  row: {
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'flex-start',
    position: 'relative',
  },
  bodyView: {
    flex: 1,
    alignItems: 'center',
  },
  loupeContainer: {
    position: 'absolute',
    top: 0,
    left: 0,
    width: LOUPE_SIZE,
    height: LOUPE_SIZE,
    zIndex: layers.overlay,
  },
  loupeClip: {
    width: LOUPE_SIZE,
    height: LOUPE_SIZE,
    borderRadius: layout.borderRadiusFull,
    overflow: 'hidden',
    borderWidth: stroke.three,
    backgroundColor: colors.surfaceRaised,
    justifyContent: 'center',
    alignItems: 'center',
  },
  loupeClipDark: {
    backgroundColor: darkColors.surfaceRaised,
  },
  loupeBody: {
    position: 'absolute',
    top: 0,
    left: 0,
  },
  loupeCrosshair: {
    width: sizes.dotSm,
    height: sizes.dotSm,
    borderRadius: layout.borderRadiusFull,
    backgroundColor: loupeChrome.crosshairDot,
    borderWidth: stroke.one,
    borderColor: loupeChrome.crosshairRing,
    zIndex: layers.raised,
  },
});
