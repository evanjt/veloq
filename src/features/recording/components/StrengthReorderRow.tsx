import { useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import { Text } from 'react-native-paper';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, { runOnJS, useAnimatedStyle, useSharedValue } from 'react-native-reanimated';
import { useTranslation } from 'react-i18next';
import type { LiveStrengthEdit, FfiLiveStrengthExercise } from 'veloqrs';

import { useTheme } from '@/shared/app';
import { Icon } from '@/shared/ui/Icon';
import { Txt } from '@/shared/ui/Txt';
import { useGestureCallback } from '@/shared/ui/useGestureCallback';
import { colors, darkColors, iconSize, layers, layout, spacing, typography } from '@/theme';

interface StrengthReorderRowProps {
  index: number;
  exercise: FfiLiveStrengthExercise;
  /** Whether an exercise sits above and below, for the handle's move actions. */
  hasPrevious: boolean;
  hasNext: boolean;
  edit: (change: LiveStrengthEdit) => void;
  /** The handle was touched, before the drag activates. */
  onDragStart: () => void;
  /** The touch on the handle ended for any reason, a cancel included. */
  onDragEnd: () => void;
  /** The handle was let go after being dragged this far down (negative: up), in points. */
  onDrop: (translationY: number) => void;
}

/**
 * An exercise collapsed to its name and set count, with a drag handle. The handle drags the row:
 * let go over the middle of another row to group the two, over an edge to move. It also carries the
 * same moves as accessibility actions, since a drag is not available to everyone.
 */
export function StrengthReorderRow({
  index,
  exercise,
  hasPrevious,
  hasNext,
  edit,
  onDragStart,
  onDragEnd,
  onDrop,
}: StrengthReorderRowProps) {
  const { t } = useTranslation();
  const { isDark } = useTheme();
  const palette = isDark ? darkColors : colors;
  const id = `strength-exercise-${index}`;
  const dragY = useSharedValue(0);
  const startOnJS = useGestureCallback(onDragStart);
  const dropOnJS = useGestureCallback(onDrop);
  const endOnJS = useGestureCallback(onDragEnd);

  const drag = useMemo(
    () =>
      Gesture.Pan()
        .withTestId(`${id}-drag`)
        // At touch down, so the list stops scrolling before its own gesture can claim the touch.
        .onBegin(() => {
          runOnJS(startOnJS)();
        })
        .onUpdate((event) => {
          dragY.set(event.translationY);
        })
        // A cancelled pan ends too, with success false, and its travel is not a drop.
        .onEnd((event, success) => {
          dragY.set(0);
          if (success) runOnJS(dropOnJS)(event.translationY);
        })
        .onFinalize(() => {
          dragY.set(0);
          runOnJS(endOnJS)();
        }),
    [id, dragY, startOnJS, dropOnJS, endOnJS]
  );
  const lift = useAnimatedStyle(() => ({
    transform: [{ translateY: dragY.get() }],
    zIndex: dragY.get() === 0 ? layers.base : layers.raised,
  }));

  const actions = [
    ...(hasPrevious ? [{ name: 'moveUp', label: t('strength.recorder.moveUp') }] : []),
    ...(hasNext ? [{ name: 'moveDown', label: t('strength.recorder.moveDown') }] : []),
    ...(hasPrevious
      ? [{ name: 'groupWithPrevious', label: t('strength.recorder.groupWithPrevious') }]
      : []),
    ...(exercise.groupNo != null
      ? [{ name: 'ungroup', label: t('strength.recorder.ungroup') }]
      : []),
  ];
  const onAction = (name: string) => {
    if (name === 'moveUp') edit({ kind: 'MoveExercise', exercise: index, to: index - 1 });
    else if (name === 'moveDown') edit({ kind: 'MoveExercise', exercise: index, to: index + 1 });
    else if (name === 'groupWithPrevious') edit({ kind: 'Group', exercise: index, to: index - 1 });
    else if (name === 'ungroup') edit({ kind: 'Ungroup', exercise: index });
  };

  return (
    <Animated.View testID={`strength-reorder-row-${index}`} style={[styles.row, lift]}>
      <GestureDetector gesture={drag}>
        <View
          testID={`${id}-handle`}
          accessible
          accessibilityRole="adjustable"
          accessibilityLabel={`${exercise.displayName}. ${t('strength.recorder.dragHandle')}`}
          accessibilityActions={actions}
          onAccessibilityAction={(event) => onAction(event.nativeEvent.actionName)}
          style={styles.handle}
        >
          <Icon name="drag" size={iconSize.md} color={palette.textSecondary} />
        </View>
      </GestureDetector>
      <Text numberOfLines={2} style={[styles.name, { color: palette.textPrimary }]}>
        {exercise.displayName}
      </Text>
      <Txt role="label" tone="secondary">
        {t('strength.setsCount', { count: exercise.sets.length })}
      </Txt>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    minHeight: layout.minTapTarget,
  },
  handle: {
    minWidth: layout.minTapTarget,
    minHeight: layout.minTapTarget,
    alignItems: 'center',
    justifyContent: 'center',
  },
  name: { ...typography.bodyCompactBold, flex: 1 },
});
