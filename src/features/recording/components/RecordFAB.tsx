import React, { useEffect } from 'react';
import { StyleSheet } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useIsFocused } from 'expo-router';
import Animated, { useAnimatedStyle, useSharedValue, withTiming } from 'react-native-reanimated';

import { navigateTo } from '@/shared/app/navigation';
import { elevatedGround } from '@/shared/ui/elevatedGround';
import { useBottomClearance } from '@/shared/ui';
import { IconButton } from '@/shared/ui/IconButton';
import { isReduceMotionOn, motionFor } from '@/shared/ui/reduceMotion';
import { useFootCover } from '@/shared/ui/bottomPills';
import { useTheme } from '@/shared/app';
import { duration, easing, floatingLayers, iconSize, layout, recording, spacing } from '@/theme';
import { useRecordingStore } from '@/features/recording/stores/RecordingStore';

const FAB_OFFSET = spacing.md;
const FAB_COVER = FAB_OFFSET + layout.recordFabSize;

interface RecordFABProps {
  /** Whether the button is on screen. It slides off the right edge when this is false. */
  visible?: boolean;
}

/** Floating action button that opens the record screen. Hidden while a session is active. */
function RecordFABInner({ visible = true }: RecordFABProps) {
  const { t } = useTranslation();
  const { isDark } = useTheme();
  // Floats absolute, so a safe area around it does not lift it by its padding.
  const bottomClearance = useBottomClearance({ insetTaken: false });
  const sessionActive = useRecordingStore((s) => s.status === 'recording' || s.status === 'paused');
  const focused = useIsFocused();
  // The bottom pills stack above the button while it shows on the screen in front.
  useFootCover('recordFab', focused && !sessionActive ? FAB_COVER : null);

  // 0 is fully out to the right, 1 in place. Reduce motion makes the move instant.
  const shown = useSharedValue(visible ? 1 : 0);
  useEffect(() => {
    shown.value = withTiming(visible ? 1 : 0, {
      duration: motionFor(isReduceMotionOn(), duration.quick),
      easing: visible ? easing.enter : easing.exit,
    });
  }, [visible, shown]);
  const slide = useAnimatedStyle(() => ({
    transform: [{ translateX: (1 - shown.value) * FAB_COVER }],
  }));

  if (sessionActive) return null;

  return (
    <Animated.View
      testID="record-fab-slot"
      style={[styles.slot, { bottom: bottomClearance + FAB_OFFSET }, slide]}
    >
      <IconButton
        testID="record-fab"
        round={layout.recordFabSize}
        ground={isDark ? recording.dark : recording.light}
        style={[
          styles.fab,
          elevatedGround('fab', isDark, isDark ? recording.dark : recording.light),
        ]}
        onPress={() => navigateTo('/record')}
        accessibilityLabel={t('recording.startActivity', 'Start activity')}
      >
        <IconButton.Glyph name="record-circle-outline" size={iconSize.xl} />
      </IconButton>
    </Animated.View>
  );
}

export const RecordFAB = React.memo(RecordFABInner);

const styles = StyleSheet.create({
  slot: {
    position: 'absolute',
    right: spacing.md,
    zIndex: floatingLayers.recordButton,
  },
  fab: {
    minWidth: layout.minTapTarget,
    minHeight: layout.minTapTarget,
  },
});
