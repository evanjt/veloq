import React, { useRef, useCallback, useEffect, useMemo } from 'react';
import { View, StyleSheet, Animated, type AccessibilityActionEvent } from 'react-native';
import { Text } from 'react-native-paper';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import { runOnJS } from 'react-native-reanimated';
import { useTranslation } from 'react-i18next';

import { useTheme } from '@/shared/app';
import { useGestureCallback } from '@/shared/ui/useGestureCallback';
import { colors, darkColors, spacing, typography, layout, zoneColour } from '@/theme';
import { RPE_MAX, RPE_MIN, rpeZone } from '../lib/rpeZone';

type RpeLabelKey = 'easy' | 'moderate' | 'hard' | 'veryHard' | 'max';

function getRpeLabelKey(value: number): RpeLabelKey {
  if (value <= 2) return 'easy';
  if (value <= 4) return 'moderate';
  if (value <= 6) return 'hard';
  if (value <= 8) return 'veryHard';
  return 'max';
}

const STEP_ACTIONS = [{ name: 'increment' }, { name: 'decrement' }];

// Past this much movement a drag activates, and a vertical move this far first fails it.
const DRAG_SLOP = 10;

function clampRpe(value: number): number {
  return Math.max(RPE_MIN, Math.min(RPE_MAX, value));
}

/** The value at `x` along a track `width` wide, snapped to a whole step. */
function rpeAt(x: number, width: number): number {
  return clampRpe(Math.round((x / width) * (RPE_MAX - RPE_MIN)) + RPE_MIN);
}

interface RpeSliderProps {
  value: number;
  onValueChange: (value: number) => void;
  textSecondary: string;
}

function RpeSliderInner({ value, onValueChange, textSecondary }: RpeSliderProps) {
  const { t } = useTranslation();
  const { isDark } = useTheme();

  const trackWidth = useRef(0);
  const animValue = useRef(new Animated.Value(value)).current;
  const currentRef = useRef(value);

  // The thumb and fill take no touches, so a touch's position is always measured on the track.
  // A drag is measured from where the touch went down, not from where it activated.
  const startX = useRef(0);

  useEffect(() => {
    animValue.setValue(value);
    currentRef.current = value;
  }, [animValue, value]);

  const grab = useCallback((x: number) => {
    startX.current = x;
  }, []);

  const drag = useCallback(
    (translationX: number) => {
      if (trackWidth.current <= 0) return;
      const val = rpeAt(startX.current + translationX, trackWidth.current);
      animValue.setValue(val);
      currentRef.current = val;
    },
    [animValue]
  );

  const tap = useCallback(
    (x: number) => {
      if (trackWidth.current <= 0) return;
      const val = rpeAt(x, trackWidth.current);
      animValue.setValue(val);
      currentRef.current = val;
      onValueChange(val);
    },
    [animValue, onValueChange]
  );

  const release = useCallback(() => {
    onValueChange(currentRef.current);
  }, [onValueChange]);

  // A drag the scroll view takes back commits nothing, so the fill returns to the saved value.
  const cancel = useCallback(() => {
    animValue.setValue(value);
    currentRef.current = value;
  }, [animValue, value]);

  const grabOnJS = useGestureCallback(grab);
  const dragOnJS = useGestureCallback(drag);
  const tapOnJS = useGestureCallback(tap);
  const releaseOnJS = useGestureCallback(release);
  const cancelOnJS = useGestureCallback(cancel);

  // A vertical move past the slop fails the drag, which leaves the touch to the scroll view around
  // the slider. A touch that never moves is a tap on the track.
  const gesture = useMemo(() => {
    const pan = Gesture.Pan()
      .activeOffsetX([-DRAG_SLOP, DRAG_SLOP])
      .failOffsetY([-DRAG_SLOP, DRAG_SLOP])
      .onBegin((e) => {
        runOnJS(grabOnJS)(e.x);
      })
      .onUpdate((e) => {
        runOnJS(dragOnJS)(e.translationX);
      })
      .onEnd((_e, success) => {
        if (success) runOnJS(releaseOnJS)();
        else runOnJS(cancelOnJS)();
      });
    const tapGesture = Gesture.Tap().onEnd((e, success) => {
      if (success) runOnJS(tapOnJS)(e.x);
    });
    return Gesture.Exclusive(pan, tapGesture);
  }, [grabOnJS, dragOnJS, tapOnJS, releaseOnJS, cancelOnJS]);

  const onAccessibilityAction = useCallback(
    (e: AccessibilityActionEvent) => {
      const delta = e.nativeEvent.actionName === 'increment' ? 1 : -1;
      const next = clampRpe(value + delta);
      if (next !== value) onValueChange(next);
    },
    [value, onValueChange]
  );

  const handleLayout = useCallback((e: { nativeEvent: { layout: { width: number } } }) => {
    trackWidth.current = e.nativeEvent.layout.width;
  }, []);

  const band = t(`recording.rpeLabels.${getRpeLabelKey(value)}`);
  const textPrimary = isDark ? darkColors.textPrimary : colors.textPrimary;
  // The effort's zone, drawn on the swatch, the thumb and the fill. The value beside it is text.
  const effortColour = zoneColour(rpeZone(value), isDark);

  return (
    <View testID="review-rpe" style={styles.rpeSection}>
      <View style={styles.rpeHeader}>
        <Text style={[styles.label, { color: textSecondary }]}>{t('recording.rpe', 'RPE')}</Text>
        <View style={styles.rpeReading}>
          <View style={[styles.rpeSwatch, { backgroundColor: effortColour }]} />
          <Text style={[styles.rpeValue, { color: textPrimary }]}>
            {value} - {band}
          </Text>
        </View>
      </View>
      <Text style={[styles.rpeDescription, { color: textSecondary }]}>
        {t('recording.rpeDescription', '1 = effortless, 10 = maximum effort')}
      </Text>
      <GestureDetector gesture={gesture}>
        <View
          style={[
            styles.rpeTrack,
            { backgroundColor: isDark ? darkColors.surfaceRaised : colors.surfaceInput },
          ]}
          onLayout={handleLayout}
          accessible
          accessibilityRole="adjustable"
          accessibilityLabel={t('recording.rpe', 'RPE')}
          accessibilityValue={{ min: RPE_MIN, max: RPE_MAX, now: value, text: `${value}, ${band}` }}
          accessibilityActions={STEP_ACTIONS}
          onAccessibilityAction={onAccessibilityAction}
        >
          {/* Filled portion -- driven by Animated.Value for smooth drag */}
          <Animated.View
            pointerEvents="none"
            style={[
              styles.rpeFill,
              {
                width: animValue.interpolate({
                  inputRange: [1, 10],
                  outputRange: ['0%', '100%'],
                }),
                backgroundColor: effortColour,
              },
            ]}
          />
          {/* Thumb -- driven by Animated.Value for smooth drag */}
          <Animated.View
            pointerEvents="none"
            style={[
              styles.rpeThumb,
              {
                left: animValue.interpolate({
                  inputRange: [1, 10],
                  outputRange: ['0%', '100%'],
                }),
                backgroundColor: effortColour,
              },
            ]}
          />
        </View>
      </GestureDetector>
      {/* Scale labels */}
      <View style={styles.rpeScaleRow}>
        <Text style={[styles.rpeScaleLabel, { color: textSecondary }]}>1</Text>
        <Text style={[styles.rpeScaleLabel, { color: textSecondary }]}>5</Text>
        <Text style={[styles.rpeScaleLabel, { color: textSecondary }]}>10</Text>
      </View>
    </View>
  );
}

export const RpeSlider = React.memo(RpeSliderInner);

/** The thumb's diameter, which its left margin halves to centre it on the value. */
const RPE_THUMB = 28;

const styles = StyleSheet.create({
  rpeSection: {
    marginTop: spacing.lg,
  },
  rpeHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: spacing.xxs,
  },
  label: {
    ...typography.label,
  },
  rpeReading: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
  },
  rpeSwatch: {
    width: spacing.smPlus,
    height: spacing.smPlus,
    borderRadius: layout.borderRadiusFull,
  },
  rpeValue: {
    ...typography.bodyBold,
  },
  rpeDescription: {
    ...typography.caption,
    marginBottom: spacing.sm,
  },
  rpeTrack: {
    height: 32,
    borderRadius: layout.borderRadiusFull,
    position: 'relative',
    justifyContent: 'center',
  },
  rpeFill: {
    position: 'absolute',
    left: 0,
    top: 0,
    bottom: 0,
    borderRadius: layout.borderRadius,
    opacity: 0.3,
  },
  rpeThumb: {
    position: 'absolute',
    width: RPE_THUMB,
    height: RPE_THUMB,
    borderRadius: layout.borderRadiusFull,
    marginLeft: -RPE_THUMB / 2,
    top: 2,
  },
  rpeScaleRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.xs,
    marginTop: spacing.xs,
  },
  rpeScaleLabel: {
    fontSize: typography.label.fontSize,
    fontVariant: ['tabular-nums'],
  },
});
