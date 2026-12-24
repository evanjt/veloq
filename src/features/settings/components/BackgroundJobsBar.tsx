import React from 'react';
import { I18nManager, StyleSheet, View, useWindowDimensions } from 'react-native';
import Animated from 'react-native-reanimated';
import { useTranslation } from 'react-i18next';

import { useTheme } from '@/shared/app';
import { useWindowInsets } from '@/shared/app/TopSafeAreaContext';
import { jobsBarSlot, useNoticeAnchor } from '@/shared/app/noticeAnchor';
import { FitText, IconButton, PressTarget } from '@/shared/ui';
import { useReduceMotion } from '@/shared/ui/reduceMotion';
import { elevatedGround } from '@/shared/ui/elevatedGround';
import { FullWindowModal } from '@/shared/ui/FullWindowModal';
import type { JobsBarState } from '@/shared/ui/useJobsBar';
import {
  colors,
  controlHeight,
  darkColors,
  layout,
  motionPresets,
  slopToMinTapTarget,
  spacing,
  typography,
} from '@/theme';

/**
 * The bar a tap on the jobs mark grows leftward over the neighbouring icons:
 * one short line, which opens Background jobs, and the mark's place at its end
 * as a close cross. A tap outside it closes it. It is drawn over the screen so
 * the tap outside reaches it, from the mark's published box.
 */
export function BackgroundJobsBar({
  bar,
  line,
  onOpen,
  testIDPrefix,
}: {
  bar: JobsBarState;
  line: string;
  onOpen: () => void;
  testIDPrefix: string;
}) {
  const { t } = useTranslation();
  const { isDark } = useTheme();
  const { width: windowWidth } = useWindowDimensions();
  const insets = useWindowInsets();
  const anchor = useNoticeAnchor((s) => s.box);
  const reduceMotion = useReduceMotion();
  if (bar.phase === 'closed') return null;

  const motion = reduceMotion ? motionPresets.noticeReduced : motionPresets.notice;

  const palette = isDark ? darkColors : colors;
  const flipsLeft = I18nManager.isRTL && I18nManager.getConstants().doLeftAndRightSwapInRTL;
  const slot = anchor
    ? jobsBarSlot(anchor, windowWidth, insets, flipsLeft)
    : { top: insets.top, right: insets.right, maxWidth: windowWidth };

  return (
    <FullWindowModal transparent visible animationType="none" onRequestClose={bar.close}>
      <PressTarget
        style={StyleSheet.absoluteFill}
        onPress={bar.close}
        accessibilityRole="button"
        accessibilityLabel={t('common.close')}
        testID={`${testIDPrefix}-bar-outside`}
      />
      <View style={[styles.slot, slot]} pointerEvents="box-none">
        {bar.out ? (
          <Animated.View
            entering={motion.entering}
            exiting={motion.exiting}
            style={[styles.bar, elevatedGround('pill', isDark)]}
            testID={`${testIDPrefix}-bar`}
          >
            <View style={styles.clip}>
              <PressTarget
                accessibilityRole="button"
                accessibilityLabel={line}
                onPress={onOpen}
                hitSlop={slopToMinTapTarget(controlHeight.buttonSm)}
                style={styles.line}
                testID={`${testIDPrefix}-bar-line`}
              >
                <FitText style={[styles.text, { color: palette.textPrimary }]}>{line}</FitText>
              </PressTarget>
              <IconButton
                accessibilityLabel={t('common.close')}
                onPress={bar.close}
                testID={`${testIDPrefix}-bar-close`}
              >
                <IconButton.Glyph name="close" />
              </IconButton>
            </View>
          </Animated.View>
        ) : null}
      </View>
    </FullWindowModal>
  );
}

const styles = StyleSheet.create({
  slot: { position: 'absolute', justifyContent: 'center' },
  bar: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: controlHeight.buttonSm,
    borderRadius: layout.borderRadiusFull,
  },
  clip: {
    flexDirection: 'row',
    alignItems: 'center',
    flexShrink: 1,
    overflow: 'hidden',
    borderRadius: layout.borderRadiusFull,
    paddingStart: spacing.smPlus,
  },
  line: { flexShrink: 1, justifyContent: 'center', minHeight: controlHeight.buttonSm },
  text: { ...typography.bodyCompactBold, flexShrink: 1 },
});
