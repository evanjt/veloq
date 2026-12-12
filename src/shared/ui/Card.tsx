/**
 * The app's card container.
 *
 * Every card drew its own radius, shadow and dark ground, so three cards on
 * one scroll had three looks. This is the one container: `flat` is the
 * default ground and draws no shadow, `raised` draws the card shadow and is
 * for the feed's tap-to-open cards only, `tinted` is a wash over the page
 * for a panel inside a card, or the one figure set apart in a detail sheet, which holds at most one tinted panel and no other card, and `floating` is the raised
 * ground at an elevation role, for a card drawn over a map. A floating card is placed by a wrapper, since the
 * caller's style carries no position. All share one radius. Content that runs to the edge takes `padding="none"`.
 *
 * The caller can lay it out and nothing else. Width, flex and self-alignment
 * apply to the container, direction, alignment and gap to its content. Background, radius, border and
 * shadow are not in the `style` type, and there is no margin: the parent stack
 * owns the spacing between cards.
 */

import React from 'react';
import { StyleSheet, View, type ViewProps, type ViewStyle } from 'react-native';

import { useTheme } from '@/shared/app';
import {
  colors,
  colorWithOpacity,
  layout,
  opacity,
  raised,
  spacing,
  stroke,
  surface,
  themePalette,
  verdictFill,
  type SurfaceStyle,
  type VerdictRung,
} from '@/theme';
import { CardHeader } from './CardHeader';
import { PressTarget } from './PressTarget';
import { accessibleActions, type AccessibleAction } from './accessibleActions';

export type CardVariant = 'flat' | 'raised' | 'tinted' | 'floating';
/** The elevation role a floating card is drawn at. */
type CardElevation = 'modal' | 'mapOverlay';
/**
 * `compact` is the inset of a panel: the card step across and the small step down. `chart` is the
 * inset of a chart card: the small-plus step across and at the top, with no bottom inset.
 */
export type CardPadding = 'none' | 'sm' | 'compact' | 'md' | 'chart';

export type CardLayoutStyle = Pick<
  ViewStyle,
  'width' | 'flex' | 'alignSelf' | 'flexDirection' | 'alignItems' | 'gap'
>;

interface CardBaseProps {
  variant: CardVariant;
  padding?: CardPadding;
  style?: CardLayoutStyle;
  testID?: string;
  /** The elevation role of a `floating` card, the map overlay's by default. */
  elevation?: CardElevation;
  /**
   * Marks the card as the one being viewed: the mark border and wash. Passing
   * `false` keeps the border's width without drawing it, so a list does not
   * shift when the mark moves.
   */
  highlighted?: boolean;
  /** Replaces the ground with the verdict's fill; `neutral` leaves it. */
  verdict?: VerdictRung;
  /** Whether touches reach the card or pass through it, for a card over a map. */
  pointerEvents?: ViewProps['pointerEvents'];
  /** The card's heading, drawn above the content in the card title role. */
  title?: string | undefined;
  /** A caption under the title that qualifies it, such as the unit its figures are in. */
  subtitle?: string | undefined;
  /** A control or figure beside the title. */
  titleAccessory?: React.ReactNode;
  children?: React.ReactNode;
}

export type CardProps =
  | (CardBaseProps & {
      onPress?: undefined;
      actions?: undefined;
      hold?: undefined;
      accessibilityLabel?: string;
      accessibilityValue?: undefined;
      /** Names a static card for a screen reader, `summary` for a figure panel. */
      accessibilityRole?: 'summary';
    })
  | (CardBaseProps & {
      onPress: () => void;
      /**
       * Replaces every child's text for a screen reader, so it carries the
       * card's values as well as its name (`composeAccessibilityLabel`).
       */
      accessibilityLabel: string;
      /** The card's current value or state, read after its name. */
      accessibilityValue?: string | undefined;
      accessibilityRole: 'button';
      /**
       * What a screen reader offers beside the press. A press target nested in
       * the card, or a swipe or hold over it, is hidden inside the card's own
       * element, so it is offered here.
       */
      actions?: readonly AccessibleAction[] | undefined;
      /** A hold on the card that is not a press, and how long it takes. */
      hold?: { delayLongPress: number; onLongPress: () => void } | undefined;
    });

const PADDING: Record<Exclude<CardPadding, 'none'>, ViewStyle> = {
  sm: { padding: spacing.sm },
  compact: { paddingHorizontal: layout.cardPadding, paddingVertical: spacing.sm },
  md: { padding: layout.cardPadding },
  chart: { paddingHorizontal: spacing.smPlus, paddingTop: spacing.smPlus },
};

function groundOf(
  variant: CardVariant,
  card: SurfaceStyle,
  isDark: boolean,
  elevation: CardElevation
): ViewStyle {
  switch (variant) {
    case 'floating':
      return {
        backgroundColor: themePalette(isDark).surfaceRaised,
        borderRadius: card.borderRadius,
        ...raised(elevation, isDark),
      };
    case 'raised':
      return card;
    case 'tinted':
      return {
        backgroundColor: themePalette(isDark).surfaceTinted,
        borderRadius: card.borderRadius,
      };
    default:
      return { backgroundColor: card.backgroundColor, borderRadius: card.borderRadius };
  }
}

/** The wash and corner of a list row that is the one being viewed, for a row that is not a card. */
export const markedRowStyle: ViewStyle = {
  backgroundColor: colorWithOpacity(colors.markCyan, opacity.tint2),
  borderRadius: layout.borderRadiusSm,
};

function toneOf(
  highlighted: boolean | undefined,
  verdict: VerdictRung | undefined,
  isDark: boolean
): ViewStyle | undefined {
  if (highlighted === undefined && (verdict === undefined || verdict === 'neutral')) {
    return undefined;
  }
  const tone: { -readonly [K in keyof ViewStyle]: ViewStyle[K] } = {};
  if (verdict !== undefined && verdict !== 'neutral') {
    tone.backgroundColor = verdictFill(verdict, isDark);
  }
  if (highlighted !== undefined) {
    tone.borderWidth = stroke.two;
    tone.borderColor = highlighted ? colors.markCyan : 'transparent';
    if (highlighted) tone.backgroundColor = markedRowStyle.backgroundColor;
  }
  return tone;
}

export function Card({
  variant,
  padding = 'md',
  style,
  testID,
  elevation = 'mapOverlay',
  highlighted,
  verdict,
  pointerEvents,
  title,
  subtitle,
  titleAccessory,
  children,
  onPress,
  accessibilityLabel,
  accessibilityValue,
  accessibilityRole,
  actions,
  hold,
}: CardProps) {
  const { isDark } = useTheme();

  const card = surface('card', isDark);
  const ground = [groundOf(variant, card, isDark, elevation), toneOf(highlighted, verdict, isDark)];

  const bodyStyle: ViewStyle =
    padding === 'none'
      ? { overflow: 'hidden', borderRadius: layout.borderRadius }
      : PADDING[padding];

  const { flexDirection, alignItems, gap, ...outer } = style ?? {};
  const inner: ViewStyle = {
    ...(flexDirection !== undefined && { flexDirection }),
    ...(alignItems !== undefined && { alignItems }),
    ...(gap !== undefined && { gap }),
  };

  const body = (
    <View testID={testID ? `${testID}-body` : undefined} style={[styles.body, bodyStyle, inner]}>
      {title != null && (
        <CardHeader
          title={title}
          subtitle={subtitle}
          accessory={titleAccessory}
          testID={testID ? `${testID}-header` : undefined}
        />
      )}
      {children}
    </View>
  );

  if (onPress) {
    return (
      <PressTarget
        testID={testID}
        accessibilityRole={accessibilityRole}
        accessibilityLabel={accessibilityLabel}
        accessibilityValue={accessibilityValue ? { text: accessibilityValue } : undefined}
        {...accessibleActions(actions)}
        {...hold}
        onPress={onPress}
        style={[ground, outer]}
      >
        {body}
      </PressTarget>
    );
  }

  return (
    <View
      testID={testID}
      pointerEvents={pointerEvents}
      accessibilityRole={accessibilityRole}
      accessibilityLabel={accessibilityLabel}
      style={[ground, outer]}
    >
      {body}
    </View>
  );
}

const styles = StyleSheet.create({
  body: { flexGrow: 1 },
});
