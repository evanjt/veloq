import {
  Easing,
  FadeIn,
  FadeInDown,
  FadeOut,
  FadeOutUp,
  SlideInUp,
  SlideOutUp,
  withTiming,
} from 'react-native-reanimated';
import type { EntryAnimationsValues, ExitAnimationsValues } from 'react-native-reanimated';

import { durationTokens, easingTokens } from './tokens.generated';

/**
 * How long things move, in milliseconds. The style guide's nine durations:
 * an exit is never longer than the entry it closes, a loop that shows no
 * progress stops after three cycles, and status text holds for `hold` and
 * changes with a `message` cross-fade.
 */
export const duration = {
  instant: durationTokens['duration-instant'],
  quick: durationTokens['duration-quick'],
  exit: durationTokens['duration-exit'],
  standard: durationTokens['duration-standard'],
  slow: durationTokens['duration-slow'],
  message: durationTokens['duration-message'],
  pulse: durationTokens['duration-pulse'],
  hold: durationTokens['duration-hold'],
  grace: durationTokens['duration-grace'],
  loop: durationTokens['duration-loop'],
} as const;

export type MotionDuration = keyof typeof duration;

/**
 * The cubic bezier control points behind each easing. Standard is for
 * anything moving on screen, enter for something arriving, exit for something
 * leaving. Linear is for loops and progress only.
 */
export const easingCurve = {
  standard: easingTokens['easing-standard'],
  enter: easingTokens['easing-enter'],
  exit: easingTokens['easing-exit'],
  linear: easingTokens['easing-linear'],
} as const;

/** Reanimated easings for the four curves. */
export const easing = {
  standard: Easing.bezier(...easingCurve.standard),
  enter: Easing.bezier(...easingCurve.enter),
  exit: Easing.bezier(...easingCurve.exit),
  linear: Easing.linear,
};

/** The paired durations, for an animation driven by hand rather than by a preset. */
export const motionPairs = {
  /** A banner in the top slot. */
  banner: { enter: duration.standard, exit: duration.exit },
  /** A floating pill. */
  pill: { enter: duration.exit, exit: duration.quick },
  /** A card arriving in a feed. */
  card: { enter: duration.slow, exit: duration.exit },
  /** One line of words cross-fading into the next inside a pill that stays. */
  message: { enter: duration.message, exit: duration.message },
  /**
   * A status notice branching out of the jobs mark and folding back into it.
   * Its words fade over `words` at the end of the entry and the start of the
   * exit, and under reduce motion the anchored pill fades over `reduced`.
   */
  notice: {
    enter: duration.standard,
    exit: duration.exit,
    words: duration.instant,
    reduced: duration.quick,
  },
} as const;

/**
 * Layout animations for each pair. Every banner, pill and card takes these
 * objects rather than building its own, so they enter and leave alike.
 */
export const motionPresets = {
  banner: {
    entering: SlideInUp.duration(motionPairs.banner.enter).easing(easing.enter),
    exiting: SlideOutUp.duration(motionPairs.banner.exit).easing(easing.exit),
  },
  pill: {
    entering: FadeIn.duration(motionPairs.pill.enter),
    exiting: FadeOut.duration(motionPairs.pill.exit),
  },
  card: {
    entering: FadeIn.duration(motionPairs.card.enter),
    exiting: FadeOut.duration(motionPairs.card.exit),
  },
  /** A view laid over another that appears and leaves in place. */
  overlay: {
    entering: FadeIn.duration(duration.standard),
    exiting: FadeOut.duration(duration.exit),
  },
  /** A panel that opens in place under its control. */
  panel: {
    entering: FadeIn.duration(duration.standard),
    exiting: FadeOut.duration(duration.quick),
  },
  /** A status line dropping in from above and lifting away. */
  status: {
    entering: FadeInDown.duration(duration.exit),
    exiting: FadeOutUp.duration(duration.quick),
  },
  message: {
    entering: FadeIn.duration(motionPairs.message.enter),
    exiting: FadeOut.duration(motionPairs.message.exit),
  },
  /**
   * A bar that grows out of the control at its trailing edge and folds back
   * into it: its width runs from nothing to its own, the trailing edge fixed.
   * The view clips its own content while it moves.
   */
  notice: {
    entering: (values: EntryAnimationsValues) => {
      'worklet';
      const trailing = values.targetOriginX + values.targetWidth;
      return {
        initialValues: { originX: trailing, width: 0 },
        animations: {
          originX: withTiming(values.targetOriginX, {
            duration: motionPairs.notice.enter,
            easing: easing.enter,
          }),
          width: withTiming(values.targetWidth, {
            duration: motionPairs.notice.enter,
            easing: easing.enter,
          }),
        },
      };
    },
    exiting: (values: ExitAnimationsValues) => {
      'worklet';
      const trailing = values.currentOriginX + values.currentWidth;
      return {
        initialValues: { originX: values.currentOriginX, width: values.currentWidth },
        animations: {
          originX: withTiming(trailing, {
            duration: motionPairs.notice.exit,
            easing: easing.exit,
          }),
          width: withTiming(0, { duration: motionPairs.notice.exit, easing: easing.exit }),
        },
      };
    },
  },
};

/**
 * Map camera moves. The style guide has no rung for them yet, so each is
 * named here rather than typed at the call. Under reduce motion they jump.
 */
export const cameraMove = {
  /** Zooming into a cluster of few activities. */
  short: 300,
  /** Fanning out a cluster, or framing a preview area. */
  brisk: 400,
  /** Framing a region or a section, following a position, or turning north up. */
  move: 500,
  /** Framing a whole route in 3D, or zooming into a large cluster. */
  long: 600,
} as const;
