/**
 * The app's button, and the only one.
 *
 * There were three answers in the tree and the product screens used none of
 * them: 113 files rendered a `TouchableOpacity`, 55 a `Pressable`, and 124
 * distinct `StyleSheet` keys matching `button` were the variant list nobody had
 * written down.
 *
 * **One visual on both platforms, platform feedback underneath.** The idiom
 * rule takes the platform for navigation chrome and sheets and keeps the app's
 * own for what the screens draw, and a button is the second. So the shape, the
 * ground and the type are the app's, and what differs is the press, an opacity
 * fade on iOS against a Material ripple on Android, and the tap target, which
 * takes each platform's own minimum through `layout.minTapTarget`.
 *
 * **Drawn compact, reached through slop.** A button is drawn at its rung of
 * `controlHeight` and the rest of the platform minimum is hit slop, so the
 * target holds and a button bar does not read as a row of boxes.
 *
 * **The button owns its glyph.** A caller names the glyph and the button draws
 * it at the icon rung of its size, `iconSize.sm` beside the small label and
 * `iconSize.md` beside the medium one, in the label's own ink, so each variant
 * gets the right colour with no caller input and a control never draws two.
 *
 * Tokens only. No hex literal and no `fontSize` number, which is what makes
 * converting the eighty-odd call sites mechanical rather than a redesign.
 */

import React, { useRef } from 'react';
import {
  ActivityIndicator,
  StyleSheet,
  Text,
  View,
  type StyleProp,
  type ViewStyle,
  type TextLayoutEvent,
  type ViewInstance,
} from 'react-native';

import type { MaterialCommunityIcons } from '@expo/vector-icons';

import { useTheme } from '@/shared/app';
import { useButtonShapes } from '@/shared/ui/buttonShapes';
import { ChromeIcon, type ChromeRole } from '@/shared/ui/ChromeIcon';
import { DisclosureChevron } from '@/shared/ui/DisclosureChevron';
import * as haptics from '@/shared/ui/haptics';
import { pressedOpacity } from '@/shared/ui/pressFeedback';
import { PressTarget } from '@/shared/ui/PressTarget';
import {
  colors,
  controlHeight,
  darkColors,
  iconSize,
  layout,
  opacity,
  slopToMinTapTarget,
  spacing,
  typography,
  stroke,
} from '@/theme';
import { midWordBreak } from './midWordBreak';
import { Icon } from './Icon';
import { SportIcon } from '@/shared/activity/SportIcon';
import { DENSE_TEXT_SCALE } from './DenseText';
import { FitText } from './FitText';
import { Stack } from './Stack';

export type ButtonVariant = 'primary' | 'secondary' | 'ghost' | 'destructive' | 'destructiveText';
/**
 * `compact` is drawn at the selector chip's height with the small label, so a
 * control beside chips reads at the same height and reaches the tap target
 * through the same slop.
 */
export type ButtonSize = 'sm' | 'md' | 'compact';
/** The sizes a selector chip draws at. */
type ChipSize = Exclude<ButtonSize, 'compact'>;

type MaterialGlyph = keyof typeof MaterialCommunityIcons.glyphMap;

/**
 * What sits beside a label. The button sizes and colours it; a caller only
 * names it.
 *
 * - A glyph name, drawn in the label's ink.
 * - `{ chrome }`, an action every app has, in the platform's own glyph.
 * - `{ name, ink }`, a glyph whose colour carries meaning of its own, such as
 *   a sport or a chart series. The call site says why.
 * - `{ spinner: true }`, work running behind a button that still takes a press,
 *   such as Cancel. A button whose press is refused meanwhile is `loading`.
 */
export type ButtonGlyph =
  | MaterialGlyph
  | { chrome: ChromeRole }
  | { name: MaterialGlyph; ink: string }
  | { sport: string; ink: string }
  | { spinner: true };

export interface ButtonProps {
  label: string;
  /** What a screen reader says when the label alone does not name the action. */
  accessibilityLabel?: string;
  /** What the press does, for a screen reader, when the label does not say. */
  accessibilityHint?: string;
  onPress: () => void;
  variant?: ButtonVariant;
  size?: ButtonSize;
  disabled?: boolean;
  /**
   * The press opens a confirmation. A destructive button then fires no haptic of its own: the
   * confirm's accept does, once.
   */
  opensConfirm?: boolean;
  /**
   * Hides the label under a spinner and refuses the press. The label stays in the
   * layout, so the button keeps its width.
   */
  loading?: boolean;
  /** Caps the label's system text size, on a surface that cannot reflow. */
  dense?: boolean;
  /**
   * The button opens and closes something in place, and this is whether it is
   * open. With no `icon` of its own it draws the disclosure chevron.
   */
  expanded?: boolean;
  /**
   * The button opens a list of choices and reads the current one, so its
   * chevron trails the label as a menu's does rather than leading it.
   */
  opensMenu?: boolean;
  /** Sits before the label, inside the same tap target. */
  icon?: ButtonGlyph;
  style?: StyleProp<ViewStyle>;
  testID?: string;
  labelTestID?: string;
  /** The pressable, for a sheet that anchors to the control that opened it. */
  ref?: React.Ref<ViewInstance>;
}

/**
 * The ground, the border and the text, per variant and per theme. With Button
 * Shapes on, a ghost button takes the secondary edge, since it has no ground to
 * read as a control.
 */
export function paint(variant: ButtonVariant, isDark: boolean, shapes = false) {
  const palette = isDark ? darkColors : colors;
  switch (variant) {
    case 'secondary':
      return {
        backgroundColor: palette.surface,
        // A control's edge is a mark rather than a divider, so it takes the control edge at 3:1.
        borderColor: palette.controlBoundary,
        borderWidth: stroke.one,
        color: palette.textPrimary,
      };
    case 'ghost':
      return {
        backgroundColor: 'transparent',
        // The edge is always there at its width, so turning the setting on moves no layout.
        borderColor: shapes ? palette.controlBoundary : 'transparent',
        borderWidth: stroke.one,
        // A label with no ground of its own is text on the page, so it takes the accent's text role.
        color: palette.actionLink,
      };
    case 'destructive':
      return {
        // A deep red under white in both themes, so the destructive label never changes ink.
        backgroundColor: palette.dangerFill,
        borderColor: palette.dangerFill,
        borderWidth: 0,
        color: colors.textOnFill,
      };
    case 'destructiveText':
      return {
        // A text button beside solid ones: the red is the label's own ink, with no ground to weigh it.
        backgroundColor: 'transparent',
        borderColor: 'transparent',
        borderWidth: stroke.one,
        color: palette.dangerFill,
      };
    case 'primary':
    default:
      return {
        backgroundColor: palette.actionPrimary,
        borderColor: palette.actionPrimary,
        borderWidth: 0,
        color: colors.textOnFill,
      };
  }
}

/** The glyph rung beside each label size. */
const GLYPH_SIZE = {
  sm: iconSize.sm,
  md: iconSize.md,
  compact: iconSize.sm,
} as const;

/**
 * What a button spends beside its label, in dp: padding and edge on both sides, and the glyph with
 * its gap when it draws one. A row of buttons weighs a label's longest word against its share
 * plus this.
 */
export function buttonChromeWidth(size: ButtonSize, hasGlyph: boolean): number {
  const padding = size === 'md' ? spacing.md : spacing.smPlus;
  return padding * 2 + stroke.one * 2 + (hasGlyph ? GLYPH_SIZE[size] + spacing.xs : 0);
}

/** The type a button's label is drawn in, for measuring a word as the button will draw it. */
export function buttonLabelType(size: ButtonSize) {
  return size === 'md' ? typography.bodyBold : typography.bodySmallBold;
}

function Glyph({ glyph, size, color }: { glyph: ButtonGlyph; size: number; color: string }) {
  if (typeof glyph === 'string') {
    return <Icon name={glyph} size={size} color={color} />;
  }
  if ('chrome' in glyph) return <ChromeIcon name={glyph.chrome} size={size} color={color} />;
  if ('spinner' in glyph) return <ActivityIndicator size="small" color={color} />;
  if ('sport' in glyph) return <SportIcon type={glyph.sport} size={size} color={glyph.ink} />;
  return <Icon name={glyph.name} size={size} color={glyph.ink} />;
}

export function Button({
  label,
  accessibilityLabel,
  accessibilityHint,
  onPress,
  variant = 'primary',
  size = 'md',
  disabled = false,
  loading = false,
  dense = false,
  opensConfirm = false,
  expanded,
  opensMenu = false,
  icon,
  style,
  testID,
  labelTestID,
  ref,
}: ButtonProps) {
  const { isDark } = useTheme();
  const skin = paint(variant, isDark, useButtonShapes());
  const inert = disabled || loading;
  const reported = useRef(false);
  // console.error survives a release bundle, so a device job's log carries the report.
  const reportMidWordBreak = (event: TextLayoutEvent) => {
    if (reported.current) return;
    const word = midWordBreak(
      label,
      event.nativeEvent.lines.map((line) => line.text)
    );
    if (word === null) return;
    reported.current = true;
    console.error(`[MidWordBreak] button label "${label}" broke inside "${word}"`);
  };
  const glyphSize = GLYPH_SIZE[size];
  const hasSibling = icon !== undefined || expanded !== undefined || opensMenu;
  // A destructive button acts on press, so it carries the weight of the act itself.
  const handlePress =
    variant === 'destructive' && !opensConfirm
      ? () => {
          haptics.medium();
          onPress();
        }
      : onPress;

  return (
    <PressTarget
      ref={ref}
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityHint={accessibilityHint}
      accessibilityState={{
        disabled,
        busy: loading,
        ...(expanded !== undefined && { expanded }),
      }}
      hitSlop={BUTTON_SLOP[size]}
      disabled={inert}
      fade={false}
      onPress={handlePress}
      style={({ pressed }) => [
        styles.base,
        styles[size],
        {
          backgroundColor: skin.backgroundColor,
          borderColor: skin.borderColor,
          borderWidth: skin.borderWidth,
          opacity: inert ? opacity.disabled : pressedOpacity(pressed),
        },
        style,
      ]}
    >
      <Stack
        row
        gap="xs"
        testID={testID ? `${testID}-content` : undefined}
        style={[styles.content, loading && styles.hidden]}
      >
        {icon !== undefined ? (
          <Glyph glyph={icon} size={glyphSize} color={skin.color} />
        ) : expanded !== undefined && !opensMenu ? (
          <DisclosureChevron expanded={expanded} size={glyphSize} color={skin.color} />
        ) : null}
        <Text
          testID={labelTestID ?? (testID && `${testID}-label`)}
          onTextLayout={reportMidWordBreak}
          {...(dense ? { maxFontSizeMultiplier: DENSE_TEXT_SCALE } : {})}
          style={[
            size === 'md' ? styles.labelMd : styles.labelSm,
            hasSibling ? styles.labelBeside : styles.label,
            { color: skin.color },
          ]}
        >
          {label}
        </Text>
        {opensMenu ? (
          <DisclosureChevron expanded={!!expanded} size={glyphSize} color={skin.color} />
        ) : null}
      </Stack>
      {loading ? (
        <View
          testID={testID ? `${testID}-spinner-frame` : undefined}
          style={[StyleSheet.absoluteFill, styles.spinnerFrame]}
          pointerEvents="none"
        >
          <ActivityIndicator
            testID={testID ? `${testID}-spinner` : undefined}
            color={skin.color}
            size="small"
          />
        </View>
      ) : null}
    </PressTarget>
  );
}

/**
 * The selected chip's fill, outline and label ink, which every selector chip
 * draws, so a chip built around its own content reads as the same control.
 */
export function selectedChipPaint(isDark: boolean): {
  fill: string;
  outline: string;
  ink: string;
} {
  const palette = isDark ? darkColors : colors;
  return {
    fill: palette.controlOn,
    outline: palette.focusRing,
    ink: colors.textOnFill,
  };
}

/**
 * The frame of a selector chip drawn around its own content: the selected fill
 * and outline, or `idleFill` with no edge. The edge keeps its width in both
 * states, so choosing a chip does not move its row.
 */
export function chipFrame(selected: boolean, isDark: boolean, idleFill: string): ViewStyle {
  const paint = selectedChipPaint(isDark);
  return {
    backgroundColor: selected ? paint.fill : idleFill,
    borderColor: selected ? paint.outline : 'transparent',
    borderWidth: stroke.one,
  };
}

/** A selected chip's own ground and the label set on it. */
export interface ChipAccent {
  fill: string;
  ink: string;
}

/**
 * A map-key swatch for a chip that keys a drawn line: one bar, or three short bars for a dashed
 * line, in the line's own colour. Filled while the layer is drawn and hollow once it is hidden.
 */
export interface ChipLineKey {
  color: string;
  drawn: boolean;
  dashed?: boolean;
}

const DASH_KEYS = ['a', 'b', 'c'];

export interface ToggleButtonProps {
  label: string;
  /** Absent for a chip that is only a key entry: it then reads as text and takes no press. */
  onPress?: (() => void) | undefined;
  /** Drawn in the label's ink at the size's icon rung, as on `Button`. */
  icon?: ButtonGlyph;
  /**
   * The icon alone stands for the option, for a row whose glyphs tell its options apart. The label
   * is still what a screen reader reads.
   */
  iconOnly?: boolean;
  selected?: boolean;
  disabled?: boolean;
  size?: ChipSize;
  /**
   * The ground and label when selected, for an exception to the selected
   * colours. They come as a pair, so a fill never takes an ink chosen for
   * another ground; the ink has to clear 4.5:1 on the fill.
   */
  accent?: ChipAccent;
  /**
   * A leading dot in this colour, in both states, for an option that stands for a sport or a
   * series. The dot repeats the chip's label, so it owes no contrast on the chip ground; a colour
   * that has to be read on its own is not a chip mark.
   */
  mark?: string;
  /**
   * A leading line swatch for a chip that keys a layer on a map. The chip is then a switch whose
   * state is the layer being drawn rather than a selection, so it stays unselected, its label
   * takes the body ink while drawn, and it dims once hidden.
   */
  lineKey?: ChipLineKey;
  /** A number after the label, drawn smaller in the label's ink, such as how many items the option holds. */
  count?: number;
  /**
   * Unselected, the chip carries the neutral control outline, for an option set apart from its
   * neighbours by a key beside the row. Selected, it is the plain selected chip.
   */
  outlined?: boolean;
  /**
   * Unselected, the label takes the body ink rather than the secondary, for the options of a
   * segmented bar that has to read as a live control rather than a row of quiet filters.
   */
  strongLabel?: boolean;
  /**
   * The chip opens and closes content in place: a disclosure chevron follows the label and the
   * state is reported as expanded or collapsed.
   */
  expanded?: boolean;
  /** What a tap does, when the label alone does not say it. Defaults to the label. */
  accessibilityLabel?: string;
  style?: StyleProp<ViewStyle>;
  testID?: string;
}

/**
 * The app's selector chip: one option among a few, the chosen one filled.
 *
 * Every selector draws this one chip, whether it sits in a filter row, a
 * section page's plot switch or a settings row, so a row of them reads as one
 * control. The chosen chip is filled in `controlOn` against the neutral fill
 * and outlined in `focusRing`, the selected outline. In light the fill alone
 * steps 5:1 or more from the neutral fill; in dark it steps under 3:1 on a
 * card, so the outline is the cue that survives greyscale and colour
 * blindness. Every chip carries the same border width, so choosing one does
 * not move the row. It is on `accessibilityState.selected` so a screen reader
 * reads it at all. Colour alone is not a state.
 *
 * A press that chooses an unselected chip ticks the `selection` haptic; a press on the chosen one
 * changes nothing and stays still.
 */
export function ToggleButton({
  label,
  onPress,
  icon,
  iconOnly = false,
  selected = false,
  disabled = false,
  size = 'sm',
  accent,
  mark,
  lineKey,
  count,
  outlined = false,
  strongLabel = false,
  expanded,
  accessibilityLabel,
  style,
  testID,
}: ToggleButtonProps) {
  const { isDark } = useTheme();
  const palette = isDark ? darkColors : colors;
  const selectedPaint = selectedChipPaint(isDark);
  const idleInk = strongLabel || lineKey?.drawn ? palette.textPrimary : palette.textSecondary;
  const labelInk = selected ? (accent?.ink ?? selectedPaint.ink) : idleInk;
  const handlePress =
    onPress === undefined
      ? undefined
      : selected
        ? onPress
        : () => {
            haptics.selection();
            onPress();
          };
  const keyRole = lineKey ? (onPress ? 'switch' : 'text') : 'button';
  const keyState = lineKey
    ? onPress
      ? { checked: lineKey.drawn, disabled }
      : { disabled }
    : { selected, disabled, ...(expanded !== undefined && { expanded }) };

  const glyphSize = GLYPH_SIZE[size];
  return (
    <PressTarget
      testID={testID}
      accessibilityRole={keyRole}
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={keyState}
      hitSlop={CHIP_SLOP[size]}
      disabled={disabled}
      fade={false}
      onPress={handlePress}
      style={({ pressed }) => [
        styles.chip,
        size === 'sm' ? styles.chipSm : styles.chipMd,
        {
          backgroundColor: selected ? (accent?.fill ?? selectedPaint.fill) : palette.fillNeutral,
          borderColor: selected
            ? (accent?.fill ?? selectedPaint.outline)
            : outlined
              ? palette.controlBoundary
              : 'transparent',
          opacity: disabled
            ? opacity.disabled
            : lineKey && !lineKey.drawn
              ? opacity.dim
              : pressedOpacity(pressed),
        },
        style,
      ]}
    >
      <Stack row gap="xs">
        {lineKey ? (
          <View
            testID={testID ? `${testID}-key` : undefined}
            style={
              lineKey.dashed
                ? styles.chipKeyDashed
                : [
                    styles.chipKeyBar,
                    {
                      borderColor: lineKey.color,
                      backgroundColor: lineKey.drawn ? lineKey.color : 'transparent',
                    },
                  ]
            }
          >
            {lineKey.dashed
              ? DASH_KEYS.map((k) => (
                  <View
                    key={k}
                    style={[
                      styles.chipKeyDash,
                      {
                        borderColor: lineKey.color,
                        backgroundColor: lineKey.drawn ? lineKey.color : 'transparent',
                      },
                    ]}
                  />
                ))
              : null}
          </View>
        ) : null}
        {mark !== undefined ? (
          <View
            testID={testID ? `${testID}-mark` : undefined}
            style={[styles.chipMark, { backgroundColor: mark }]}
          />
        ) : null}
        {icon !== undefined ? (
          <Glyph glyph={icon} size={GLYPH_SIZE[size]} color={labelInk} />
        ) : null}
        {iconOnly && icon !== undefined ? null : (
          <FitText
            maxFontSizeMultiplier={DENSE_TEXT_SCALE}
            testID={testID ? `${testID}-label` : undefined}
            style={[styles.chipLabel, { color: labelInk }]}
          >
            {label}
            {count !== undefined && (
              <Text
                maxFontSizeMultiplier={DENSE_TEXT_SCALE}
                testID={testID ? `${testID}-count` : undefined}
                style={[styles.chipCount, { color: labelInk }]}
              >
                {' '}
                {count}
              </Text>
            )}
          </FitText>
        )}
        {expanded !== undefined ? (
          <DisclosureChevron expanded={expanded} size={glyphSize} color={labelInk} />
        ) : null}
      </Stack>
    </PressTarget>
  );
}

export interface ToggleButtonRowOption<T extends string> {
  value: T;
  label: string;
  testID?: string;
  /** A leading dot in the series colour, for an option that stands for a series. */
  mark?: string;
  /** The selected chip's own fill and the ink set on it, always as a pair. */
  accent?: ChipAccent;
}

export interface ToggleButtonRowProps<T extends string> {
  options: readonly ToggleButtonRowOption<T>[];
  value: T;
  onValueChange: (value: T) => void;
  /**
   * `fill` shares the width equally between the chips, for two or three short options that
   * belong side by side. `hug` sizes each chip to its label and wraps the chips onto another
   * line when they are wider than the row, so every option stays in view at large text and in
   * long locales. A sideways scroll hid the last chip past the edge with nothing to say it was
   * there. A chip wider than the whole row shrinks to it, and its label fits inside.
   */
  layout?: 'fill' | 'hug';
  style?: StyleProp<ViewStyle>;
  testID?: string;
}

/**
 * A row of `ToggleButton`, one per option, with exactly one selected. A press on the chosen
 * option reports nothing, since nothing changed.
 */
export function ToggleButtonRow<T extends string>({
  options,
  value,
  onValueChange,
  layout: rowLayout = 'fill',
  style,
  testID,
}: ToggleButtonRowProps<T>) {
  const chips = options.map((option) => (
    <ToggleButton
      key={option.value}
      {...(option.testID && { testID: option.testID })}
      label={option.label}
      selected={option.value === value}
      {...(option.mark && { mark: option.mark })}
      {...(option.accent && { accent: option.accent })}
      onPress={() => {
        if (option.value !== value) onValueChange(option.value);
      }}
      style={rowLayout === 'fill' ? styles.toggleCell : styles.toggleHug}
    />
  ));

  return (
    <View
      testID={testID}
      style={[styles.toggleRow, rowLayout === 'hug' && styles.toggleRowWrap, style]}
    >
      {chips}
    </View>
  );
}

const BUTTON_HEIGHT = {
  sm: controlHeight.buttonSm,
  md: controlHeight.button,
  compact: controlHeight.chip,
} as const;
const CHIP_HEIGHT = {
  sm: controlHeight.chip,
  md: controlHeight.button,
} as const;
const BUTTON_SLOP = {
  sm: slopToMinTapTarget(BUTTON_HEIGHT.sm),
  md: slopToMinTapTarget(BUTTON_HEIGHT.md),
  compact: slopToMinTapTarget(BUTTON_HEIGHT.compact),
} as const;
const CHIP_SLOP = {
  sm: slopToMinTapTarget(CHIP_HEIGHT.sm),
  md: slopToMinTapTarget(CHIP_HEIGHT.md),
} as const;

const styles = StyleSheet.create({
  // Adjacent small targets keep 8 pt between their drawn edges.
  toggleRow: {
    flexDirection: 'row',
    gap: spacing.sm,
  },
  // Wrapped lines keep the same 8 pt between them, centred under one another.
  toggleRowWrap: {
    flexWrap: 'wrap',
    justifyContent: 'center',
  },
  toggleCell: {
    flex: 1,
  },
  toggleHug: {
    flexShrink: 1,
  },
  base: {
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: layout.borderRadiusMd,
    overflow: 'hidden',
  },
  sm: {
    minHeight: BUTTON_HEIGHT.sm,
    paddingHorizontal: spacing.smPlus,
    paddingVertical: spacing.xs,
  },
  md: {
    minHeight: BUTTON_HEIGHT.md,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
  },
  compact: {
    minHeight: BUTTON_HEIGHT.compact,
    paddingHorizontal: spacing.smPlus,
  },
  // Hidden rather than unmounted, so a loading button measures what an idle one does.
  hidden: {
    opacity: 0,
  },
  spinnerFrame: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  // A label alone wraps against the button's own width, never against a shrink share: a share one
  // sub-pixel under the measured text dropped the last word out of the button.
  content: {
    maxWidth: '100%',
  },
  label: {
    textAlign: 'center',
  },
  // Beside a glyph the label shrinks, which is what lets it wrap at large text sizes.
  labelBeside: {
    flexShrink: 1,
    textAlign: 'center',
  },
  // Both labels are semibold, so a small button reads as a smaller copy of the medium one.
  labelSm: typography.bodySmallBold,
  labelMd: typography.bodyBold,
  chip: {
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: layout.borderRadiusFull,
    borderWidth: stroke.one,
    overflow: 'hidden',
    gap: spacing.xs,
  },
  chipSm: {
    minHeight: CHIP_HEIGHT.sm,
    paddingHorizontal: spacing.smPlus,
  },
  chipMd: {
    minHeight: CHIP_HEIGHT.md,
    paddingHorizontal: spacing.md,
  },
  chipLabel: {
    ...typography.bodyCompactBold,
  },
  // The data-mark size, so a chip keys its series as a legend does.
  chipMark: {
    width: spacing.sm,
    height: spacing.sm,
    borderRadius: layout.borderRadiusXs,
  },
  chipCount: {
    ...typography.caption,
  },
  chipKeyBar: {
    width: spacing.md - spacing.xxs,
    height: spacing.xs,
    borderRadius: layout.borderRadiusFull,
    borderWidth: stroke.one,
  },
  chipKeyDashed: {
    width: spacing.md - spacing.xxs,
    height: spacing.xs,
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  chipKeyDash: {
    width: spacing.xs,
    height: spacing.xs,
    borderRadius: layout.borderRadiusFull,
    borderWidth: stroke.one,
  },
});
