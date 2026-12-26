/**
 * A single-choice segmented track: a grey track with one segment per option,
 * each its word and, when the caller gives one, its count or a badge, the chosen
 * option raised on the track.
 *
 * It is not a row of selector chips, so it never reads as a second row of the
 * chips above or below it. An option may carry the colour it is keyed by, drawn
 * as a small mark before its word. The options, counts and colours are the
 * caller's, so the switch counts and colours nothing itself.
 */

import React from 'react';
import { StyleSheet, Text, View, type StyleProp, type ViewStyle } from 'react-native';
import { useTranslation } from 'react-i18next';

import { useTheme } from '@/shared/app';
import * as haptics from '@/shared/ui/haptics';
import { pressedOpacity } from '@/shared/ui/pressFeedback';
import { PressTarget } from '@/shared/ui/PressTarget';
import {
  colors,
  controlHeight,
  darkColors,
  layout,
  opacity,
  slopToMinTapTarget,
  spacing,
  stroke,
  typography,
} from '@/theme';
import { elevatedGround } from './elevatedGround';
import { Badge } from './Badge';
import { composeAccessibilityLabel } from './accessibilityLabel';
import { DENSE_TEXT_SCALE } from './DenseText';
import { FitText } from './FitText';
import { GoldShine, goldShineInk } from './GoldShine';
import { hiddenFromScreenReader } from './Icon';

export interface SegmentedSwitchOption<T extends string> {
  value: T;
  label: string;
  /** Shown after the label, and spoken with it. */
  count?: number;
  /** A status word drawn as a neutral badge after the label, and spoken with it. */
  badge?: string;
  /** The colour the segment is keyed by, drawn as a mark before its label. */
  mark?: string;
  /**
   * Draws the segment inside the gold shine, selected or not, and speaks it as holding a
   * new best.
   */
  highlight?: boolean;
  /** The segment stays drawn but cannot be chosen, and is spoken as disabled. */
  disabled?: boolean;
}

export interface SegmentedSwitchProps<T extends string> {
  value: T;
  options: readonly SegmentedSwitchOption<T>[];
  onChange: (value: T) => void;
  /** The track's id; each segment is `${testID}-${value}`. */
  testID: string;
  /**
   * `fill` stretches the track across its container, for a switch that is a
   * row of its own. `hug` sizes the track to its segments, for a switch that
   * sits beside other controls on a row.
   */
  fit?: 'fill' | 'hug';
  style?: StyleProp<ViewStyle>;
}

export function SegmentedSwitch<T extends string>({
  value,
  options,
  onChange,
  testID,
  fit = 'fill',
  style,
}: SegmentedSwitchProps<T>) {
  const { isDark } = useTheme();
  const palette = isDark ? darkColors : colors;
  const { t } = useTranslation();

  return (
    <View
      testID={testID}
      accessibilityRole="tablist"
      style={[
        styles.track,
        fit === 'fill' ? styles.trackFill : styles.trackHug,
        { backgroundColor: palette.fillNeutral },
        style,
      ]}
    >
      {options.map((option) => {
        const selected = option.value === value;
        const disabled = option.disabled === true;
        const ink =
          option.highlight === true
            ? goldShineInk(isDark)
            : selected
              ? palette.textPrimary
              : palette.textSecondary;
        const content = (
          <>
            {option.mark !== undefined ? (
              <View
                testID={`${testID}-${option.value}-mark`}
                style={[styles.mark, { backgroundColor: option.mark }]}
              />
            ) : null}
            <FitText
              maxFontSizeMultiplier={DENSE_TEXT_SCALE}
              style={[styles.label, { color: ink }]}
            >
              {option.label}
            </FitText>
            {option.count !== undefined ? (
              <Text maxFontSizeMultiplier={DENSE_TEXT_SCALE} style={[styles.count, { color: ink }]}>
                {option.count}
              </Text>
            ) : null}
            {option.badge !== undefined ? (
              <Badge tone="neutral" size="sm" text={option.badge} isDark={isDark} />
            ) : null}
          </>
        );
        return (
          <PressTarget
            key={option.value}
            testID={`${testID}-${option.value}`}
            accessibilityRole="tab"
            accessibilityLabel={composeAccessibilityLabel(
              option.label,
              option.count,
              option.badge,
              option.highlight === true && t('common.newBest')
            )}
            accessibilityState={{ selected }}
            {...(disabled ? { disabled } : {})}
            hitSlop={SEGMENT_SLOP}
            fade={false}
            onPress={() => {
              if (selected) return;
              haptics.selection();
              onChange(option.value);
            }}
            style={({ pressed }) => [
              styles.segment,
              selected ? elevatedGround('card', isDark, palette.surface) : null,
              { opacity: disabled ? DISABLED_OPACITY : pressedOpacity(pressed) },
            ]}
          >
            {option.highlight === true ? (
              <GoldShine testID={`${testID}-${option.value}-shine`} style={styles.shine}>
                {content}
              </GoldShine>
            ) : (
              content
            )}
          </PressTarget>
        );
      })}
    </View>
  );
}

const DISABLED_OPACITY = opacity.disabled;

const SEGMENT_SLOP = slopToMinTapTarget(controlHeight.chip);

/** How far below its track a segment still takes a press, for a surface drawn under one. */
export const SEGMENT_REACH = SEGMENT_SLOP.bottom - spacing.xxs;

/**
 * A line of content on a switch's own track, in place of its segments and at
 * their height, for a control that states something while it is not choosing.
 */
export function SegmentTrackLine({
  children,
  testID,
}: {
  children: React.ReactNode;
  testID?: string;
}) {
  const { isDark } = useTheme();
  const palette = isDark ? darkColors : colors;
  return (
    <View
      testID={testID}
      style={[styles.track, styles.trackFill, { backgroundColor: palette.fillNeutral }]}
    >
      <View style={[styles.segment, styles.line]}>
        {/* Holds the line as tall as a segment's label at every text scale. */}
        <Text
          maxFontSizeMultiplier={DENSE_TEXT_SCALE}
          style={styles.label}
          {...hiddenFromScreenReader}
        >
          {ZERO_WIDTH_SPACE}
        </Text>
        {children}
      </View>
    </View>
  );
}

const ZERO_WIDTH_SPACE = '\u200B';

const styles = StyleSheet.create({
  track: {
    flexDirection: 'row',
    padding: spacing.xxs,
    gap: spacing.xxs,
    borderRadius: layout.borderRadiusMd,
  },
  trackFill: {
    alignSelf: 'stretch',
  },
  // Sized to its segments, and given up to the row's width when the row is short.
  trackHug: {
    flexShrink: 1,
  },
  // Each segment grows from its own content rather than from a zero basis, so
  // inside a row, where the track sizes to its content, the words still fit.
  segment: {
    flexGrow: 1,
    flexShrink: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.xs,
    minHeight: controlHeight.chip,
    paddingHorizontal: spacing.sm,
    borderRadius: layout.borderRadiusSm,
    // Every segment carries the raised edge's width, so choosing one does not move the row.
    borderWidth: stroke.one,
    borderColor: 'transparent',
  },
  line: {
    justifyContent: 'flex-start',
    gap: 0,
  },
  // The shine fills the segment and lays its contents out as the segment does.
  shine: {
    flexGrow: 1,
    flexShrink: 1,
    flexDirection: 'row',
    gap: spacing.xs,
    borderRadius: layout.borderRadiusSm,
  },
  // The data-mark size, as a chip keys its series.
  mark: {
    width: spacing.sm,
    height: spacing.sm,
    borderRadius: layout.borderRadiusXs,
  },
  // The label gives way before the count, which never truncates.
  label: {
    ...typography.bodyCompactBold,
    flexShrink: 1,
  },
  count: {
    ...typography.caption,
  },
});
