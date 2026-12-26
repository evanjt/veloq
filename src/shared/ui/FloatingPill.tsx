/**
 * The floating pill. The status variant is passing status that floats over the
 * page and asks nothing of the athlete: it passes every touch through. The
 * action variant, drawn when the pill has an `onPress`, is a quick return: one
 * button with a trailing chevron. The notice variant, drawn when the pill has
 * an `action` or an `onDismiss`, is a notice over a map: a labelled button and
 * a close at the trailing edge, and every touch beside them goes to the map.
 * A notice the athlete acts on anywhere else is a banner.
 *
 * A lead, a title and an optional detail on the raised surface with the pill
 * shadow, and in dark a 1px card edge, since a shadow alone does not lift a
 * surface off a dark page. The words wrap rather than being cut, so the pill
 * grows taller at large text.
 *
 * The anchored variant, drawn when the pill has `anchored`, is a status notice
 * branching out of the jobs mark, or the header row with no mark: the lead and the title in one row, with the
 * detail spoken rather than drawn. A title past half the bar wraps rather than
 * being cut, and the notice stays centred on the mark's row. Its surface travels from the mark's box to
 * its own and back, and its words fade in at the end of the entry and out at
 * the start of the exit. Under reduce motion it fades in place.
 */

import React, { useEffect, type ReactNode } from 'react';
import {
  Pressable,
  StyleSheet,
  View,
  type AccessibilityActionEvent,
  type ColorValue,
} from 'react-native';
import Animated, {
  Extrapolation,
  interpolate,
  useAnimatedStyle,
  useSharedValue,
  withDelay,
  withTiming,
} from 'react-native-reanimated';
import { MaterialCommunityIcons } from '@expo/vector-icons';
import { useTranslation } from 'react-i18next';

import { useTheme } from '@/shared/app';
import type { WindowBox } from '@/shared/app/noticeAnchor';
import {
  colors,
  controlHeight,
  darkColors,
  easing,
  iconSize,
  layout,
  motionPairs,
  slopToMinTapTarget,
  spacing,
  typography,
} from '@/theme';
import { elevatedGround } from './elevatedGround';
import { composeAccessibilityLabel } from './accessibilityLabel';
import { Button } from './Button';
import { Icon } from './Icon';
import { IconButton } from './IconButton';
import type { NoticeAction } from './NoticeBanner';
import { pressable, pressRipple } from './pressFeedback';
import { useMotion, useReduceMotion } from './reduceMotion';
import { useAnnounceOnAppear } from './useAnnounceOnAppear';

type IconName = React.ComponentProps<typeof MaterialCommunityIcons>['name'];

/**
 * How an anchored notice moves. `from` is the mark's box and `to` the notice's
 * own size, both laid out in the notice's slot, and null until the slot has
 * measured itself; nothing shows until then. `out` holds while the notice is
 * branching or open, and turning false folds it back into the mark.
 */
interface AnchoredMotion {
  from: WindowBox | null;
  to: { width: number; height: number } | null;
  out: boolean;
}

/** What a status notice says, for the stack that draws whichever one is out. */
export interface StatusNotice {
  icon?: IconName;
  lead?: ReactNode;
  title: string;
  detail?: string | null;
  titleKey?: string;
  numericTitle?: boolean;
  numericDetail?: boolean;
  announcement?: string | null;
  testID: string;
}

interface FloatingPillProps {
  /** The lead glyph, drawn at the small icon size. */
  icon?: IconName;
  /**
   * A lead of the pill's own in place of a glyph, such as a progress ring, or a
   * state dot and a live value. It is never narrower than a glyph.
   */
  lead?: ReactNode;
  title: string;
  /** Colours the title, for a pill that names a state in that state's role. */
  titleColor?: ColorValue;
  detail?: string | null;
  /**
   * Keys the title, so a new value cross-fades in over the old rather than
   * replacing it in one frame.
   */
  titleKey?: string;
  /** Draws the title in tabular figures, for a title that carries a count that ticks. */
  numericTitle?: boolean;
  /** Draws the detail in tabular figures, for counts that tick. */
  numericDetail?: boolean;
  /** Spoken once on iOS as the pill appears; Android reads the live region. */
  announcement?: string | null;
  /** Makes the pill the action variant: one button, with a trailing chevron. */
  onPress?: () => void;
  /** The pill's second action, reached by a long press and offered to assistive technology. */
  secondaryAction?: { label: string; onAction: () => void } | undefined;
  /** What the action pill's button is called, when the title alone does not say it. */
  accessibilityLabel?: string;
  /** Makes the pill the notice variant, with this labelled button at its trailing edge. */
  action?: NoticeAction | undefined;
  /** Makes the pill the notice variant, with a close at its trailing edge. */
  onDismiss?: () => void;
  /** Makes the pill the anchored variant, a status notice out of the jobs mark. */
  anchored?: AnchoredMotion;
  testID: string;
}

const SECONDARY_ACTION = 'longpress';

// The notice body is at least the pill's height inside its padding, and slop lifts that to the target.
const NOTICE_BODY_SLOP = slopToMinTapTarget(controlHeight.buttonSm - 2 * spacing.xs);

export function FloatingPill({
  icon,
  lead,
  title,
  detail,
  titleKey,
  numericTitle = false,
  numericDetail = false,
  announcement,
  titleColor,
  onPress,
  secondaryAction,
  accessibilityLabel,
  action,
  onDismiss,
  anchored,
  testID,
}: FloatingPillProps) {
  const { t } = useTranslation();
  const { isDark } = useTheme();
  const palette = isDark ? darkColors : colors;
  useAnnounceOnAppear(announcement);
  const pillMotion = useMotion('pill');
  const messageMotion = useMotion('message');
  if (anchored) {
    return (
      <AnchoredNotice
        motion={anchored}
        icon={icon}
        lead={lead}
        title={title}
        titleColor={titleColor}
        titleKey={titleKey}
        numericTitle={numericTitle}
        spoken={composeAccessibilityLabel(title, detail)}
        isDark={isDark}
        testID={testID}
      />
    );
  }
  const surface = [styles.pill, elevatedGround('pill', isDark)];
  // A live region with no name speaks its children, glyphs included, so it is named by its words.
  const spoken = composeAccessibilityLabel(title, detail);

  const content = (
    <>
      <View style={styles.lead}>
        {lead ??
          (icon ? <Icon name={icon} size={iconSize.sm} color={palette.iconSecondary} /> : null)}
      </View>
      <View style={styles.words}>
        <Animated.Text
          key={titleKey}
          {...(titleKey === undefined ? null : messageMotion)}
          style={[
            styles.title,
            numericTitle && styles.numeric,
            { color: titleColor ?? palette.textPrimary },
          ]}
          testID={`${testID}-title`}
        >
          {title}
        </Animated.Text>
        {detail ? (
          <Animated.Text
            style={[
              styles.detail,
              numericDetail && styles.numeric,
              { color: palette.textSecondary },
            ]}
            testID={`${testID}-detail`}
          >
            {detail}
          </Animated.Text>
        ) : null}
      </View>
    </>
  );

  const onAccessibilityAction = (event: AccessibilityActionEvent) => {
    if (event.nativeEvent.actionName === SECONDARY_ACTION) secondaryAction?.onAction();
  };

  if (onPress) {
    return (
      <Animated.View {...pillMotion} style={styles.action} pointerEvents="box-none">
        <Pressable
          style={pressable(surface)}
          android_ripple={pressRipple}
          onPress={onPress}
          onLongPress={secondaryAction?.onAction}
          accessibilityRole="button"
          accessibilityLabel={accessibilityLabel}
          accessibilityActions={
            secondaryAction ? [{ name: SECONDARY_ACTION, label: secondaryAction.label }] : undefined
          }
          onAccessibilityAction={secondaryAction ? onAccessibilityAction : undefined}
          testID={testID}
        >
          {content}
          <Icon name="chevron-right" size={iconSize.sm} color={palette.iconSecondary} />
        </Pressable>
      </Animated.View>
    );
  }

  if (action || onDismiss) {
    return (
      <Animated.View
        {...pillMotion}
        style={surface}
        pointerEvents="box-none"
        accessibilityLiveRegion="polite"
        accessibilityLabel={spoken}
        testID={testID}
      >
        {secondaryAction ? (
          <Pressable
            style={pressable(styles.noticeBody)}
            android_ripple={pressRipple}
            hitSlop={NOTICE_BODY_SLOP}
            onLongPress={secondaryAction.onAction}
            accessibilityRole="button"
            accessibilityLabel={spoken}
            accessibilityActions={[{ name: SECONDARY_ACTION, label: secondaryAction.label }]}
            onAccessibilityAction={onAccessibilityAction}
            testID={`${testID}-body`}
          >
            {content}
          </Pressable>
        ) : (
          <View style={styles.noticeBody} testID={`${testID}-body`}>
            {content}
          </View>
        )}
        {action ? (
          <Button
            label={action.label}
            onPress={action.onPress}
            variant="ghost"
            size="sm"
            testID={action.testID}
          />
        ) : null}
        {onDismiss ? (
          <IconButton
            accessibilityLabel={t('common.close', { defaultValue: 'Close' })}
            onPress={onDismiss}
            compact
            testID={`${testID}-dismiss`}
          >
            <Icon name="close" size={iconSize.sm} color={palette.iconSecondary} />
          </IconButton>
        ) : null}
      </Animated.View>
    );
  }

  return (
    <Animated.View
      {...pillMotion}
      style={surface}
      pointerEvents="none"
      accessibilityLiveRegion="polite"
      accessibilityLabel={spoken}
      testID={testID}
    >
      {content}
    </Animated.View>
  );
}

/**
 * The anchored variant. The row lays out the lead and the title on one line and
 * sizes the slot; the surface behind it is drawn on its own so it can travel
 * from the mark's box to the row's and back while the words wait.
 */
function AnchoredNotice({
  motion,
  icon,
  lead,
  title,
  titleColor,
  titleKey,
  numericTitle,
  spoken,
  isDark,
  testID,
}: {
  motion: AnchoredMotion;
  icon: IconName | undefined;
  lead: ReactNode;
  title: string;
  titleColor: ColorValue | undefined;
  titleKey: string | undefined;
  numericTitle: boolean;
  spoken: string;
  isDark: boolean;
  testID: string;
}) {
  const palette = isDark ? darkColors : colors;
  const reduceMotion = useReduceMotion();
  const messageMotion = useMotion('message');
  const { from, to, out } = motion;
  const measured = from !== null && to !== null;
  // How far the surface has travelled from the mark, and how far the words have faded in.
  const travel = useSharedValue(0);
  const words = useSharedValue(0);

  useEffect(() => {
    if (!measured) return;
    const { enter, exit, words: wordsFade, reduced } = motionPairs.notice;
    if (reduceMotion) {
      travel.value = 1;
      words.value = withTiming(out ? 1 : 0, { duration: reduced });
    } else if (out) {
      travel.value = withTiming(1, { duration: enter, easing: easing.enter });
      words.value = withDelay(enter - wordsFade, withTiming(1, { duration: wordsFade }));
    } else {
      words.value = withTiming(0, { duration: wordsFade });
      travel.value = withTiming(0, { duration: exit, easing: easing.exit });
    }
  }, [measured, out, reduceMotion, travel, words]);

  const start = from ?? { x: 0, y: 0, width: 0, height: 0 };
  const end = to ?? { width: 0, height: 0 };
  const surfaceMotion = useAnimatedStyle(() => {
    const t = travel.value;
    return {
      left: interpolate(t, [0, 1], [start.x, 0]),
      top: interpolate(t, [0, 1], [start.y, 0]),
      width: interpolate(t, [0, 1], [start.width, end.width]),
      height: interpolate(t, [0, 1], [start.height, end.height]),
      // The surface comes out of the mark rather than covering it, so it is
      // clear while it still sits over the glyph. Under reduce motion it fades
      // with the words.
      opacity: reduceMotion
        ? words.value
        : interpolate(t, [0, SURFACE_EMERGED], [0, 1], Extrapolation.CLAMP),
    };
  });
  const wordsMotion = useAnimatedStyle(() => ({ opacity: words.value }));

  return (
    <View
      style={styles.anchoredRow}
      pointerEvents="none"
      accessibilityLiveRegion="polite"
      accessibilityLabel={spoken}
      testID={testID}
    >
      <Animated.View
        style={[styles.anchoredSurface, elevatedGround('pill', isDark), surfaceMotion]}
      />
      <Animated.View style={[styles.anchoredWords, wordsMotion]}>
        <View style={styles.lead}>
          {lead ??
            (icon ? <Icon name={icon} size={iconSize.sm} color={palette.iconSecondary} /> : null)}
        </View>
        <Animated.Text
          key={titleKey}
          {...(titleKey === undefined ? null : messageMotion)}
          style={[
            styles.title,
            numericTitle && styles.numeric,
            { color: titleColor ?? palette.textPrimary },
          ]}
          testID={`${testID}-title`}
        >
          {title}
        </Animated.Text>
      </Animated.View>
    </View>
  );
}

/** The share of the travel over which the surface comes out of the mark, from clear to drawn. */
const SURFACE_EMERGED = 0.4;

const styles = StyleSheet.create({
  pill: {
    maxWidth: '100%',
    minHeight: controlHeight.buttonSm,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    paddingVertical: spacing.xs,
    paddingHorizontal: spacing.smPlus,
    borderRadius: layout.borderRadiusFull,
  },
  action: {
    maxWidth: '100%',
  },
  // The pill's own padding and height, with no surface of its own: the
  // surface is drawn behind it and travels.
  anchoredRow: {
    minHeight: controlHeight.buttonSm,
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: spacing.xs,
    paddingHorizontal: spacing.smPlus,
  },
  anchoredSurface: {
    position: 'absolute',
    borderRadius: layout.borderRadiusFull,
  },
  anchoredWords: {
    flexShrink: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
  },
  noticeBody: {
    flexShrink: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
  },
  lead: {
    minWidth: iconSize.sm,
    minHeight: iconSize.sm,
    flexDirection: 'row',
    gap: spacing.xs,
    alignItems: 'center',
    justifyContent: 'center',
  },
  // The title and the detail sit on one line while they fit, and the detail
  // drops to its own line, whole, when they do not.
  words: {
    flexShrink: 1,
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'baseline',
    columnGap: spacing.xs,
  },
  title: {
    ...typography.bodyCompactBold,
    flexShrink: 1,
  },
  detail: {
    ...typography.caption,
    flexShrink: 0,
    maxWidth: '100%',
  },
  numeric: {
    fontVariant: ['tabular-nums'],
  },
});
