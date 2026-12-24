/**
 * What a hold, a swipe or a nested press offers a screen reader.
 *
 * VoiceOver, TalkBack, Switch Control and Full Keyboard Access list a view's
 * custom actions only when the view declares them, and both screen readers
 * take a swipe for themselves. So every gesture that runs a real action names
 * it here, with the label of its visible button and the same handler.
 *
 * A view's default action, the one a screen reader fires on a double tap, is
 * passed as `defaultAction`. It is not a list entry on either platform: iOS
 * delivers a double tap only to `onAccessibilityTap`, and an `activate` entry
 * there would show in the Actions menu as the raw English word. Android has no
 * tap prop and takes the default action as an `activate` entry.
 */

import { Platform, type AccessibilityActionEvent, type AccessibilityActionInfo } from 'react-native';

export interface AccessibleAction {
  /** The name the platform dispatches by. `longpress` is the platform's own hold. */
  name: string;
  /** What the action list reads, the same string the visible control shows. */
  label?: string;
  run: () => void;
}

export interface AccessibleActionProps {
  accessibilityActions: AccessibilityActionInfo[] | undefined;
  onAccessibilityAction: ((event: AccessibilityActionEvent) => void) | undefined;
  /** iOS only: the double tap that runs the default action. */
  onAccessibilityTap: (() => void) | undefined;
}

const NONE: AccessibleActionProps = {
  accessibilityActions: undefined,
  onAccessibilityAction: undefined,
  onAccessibilityTap: undefined,
};

/**
 * The props a view spreads, dispatching each action by name. No actions and no default action
 * declares nothing. The default action runs on a double tap on iOS and as `activate` on Android.
 */
export function accessibleActions(
  actions: readonly AccessibleAction[] | undefined,
  defaultAction?: (() => void) | undefined
): AccessibleActionProps {
  const ios = Platform.OS === 'ios';
  const tap = ios && defaultAction ? defaultAction : undefined;
  const declared: AccessibilityActionInfo[] = (actions ?? []).map(({ name, label }) =>
    label === undefined ? { name } : { name, label }
  );
  if (!ios && defaultAction) declared.push({ name: 'activate' });
  if (declared.length === 0 && !tap) return NONE;
  return {
    accessibilityActions: declared.length > 0 ? declared : undefined,
    onAccessibilityAction:
      declared.length > 0
        ? (event) => {
            const name = event.nativeEvent.actionName;
            if (name === 'activate' && !ios) {
              defaultAction?.();
              return;
            }
            actions?.find((action) => action.name === name)?.run();
          }
        : undefined,
    onAccessibilityTap: tap,
  };
}
