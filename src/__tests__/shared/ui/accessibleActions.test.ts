/**
 * Scenario: a view offers a screen reader its listed actions and one default action, the gesture a
 * double tap makes.
 *
 * Expected behaviour: on iOS the default action is the double tap and no entry of the Actions menu
 * names it, since that entry would read as the raw word. On Android the default action is an
 * `activate` entry, and dispatching it runs the default action. Both platforms run a listed action
 * by its name.
 */

import { Platform, type AccessibilityActionEvent } from 'react-native';

import { accessibleActions } from '@/shared/ui/accessibleActions';

const event = (actionName: string) => ({ nativeEvent: { actionName } }) as AccessibilityActionEvent;

describe('accessibleActions', () => {
  describe('on iOS', () => {
    beforeEach(() => {
      jest.replaceProperty(Platform, 'OS', 'ios');
    });

    it('runs the default action on the double tap, and lists no entry for it', () => {
      const defaultAction = jest.fn();
      const props = accessibleActions(
        [{ name: 'editWeight', label: 'Edit weight', run: jest.fn() }],
        defaultAction
      );

      expect(props.accessibilityActions).toEqual([{ name: 'editWeight', label: 'Edit weight' }]);
      props.onAccessibilityTap?.();
      expect(defaultAction).toHaveBeenCalledTimes(1);
    });

    it('declares no actions for a view whose only action is the default one', () => {
      const defaultAction = jest.fn();
      const props = accessibleActions([], defaultAction);

      expect(props.accessibilityActions).toBeUndefined();
      expect(props.onAccessibilityAction).toBeUndefined();
      props.onAccessibilityTap?.();
      expect(defaultAction).toHaveBeenCalledTimes(1);
    });

    it('runs a listed action by its name', () => {
      const run = jest.fn();
      const props = accessibleActions([{ name: 'setOptions', run }], jest.fn());

      props.onAccessibilityAction?.(event('setOptions'));
      expect(run).toHaveBeenCalledTimes(1);
    });
  });

  describe('on Android', () => {
    beforeEach(() => {
      jest.replaceProperty(Platform, 'OS', 'android');
    });

    it('declares activate after the listed actions, and runs the default action on it', () => {
      const defaultAction = jest.fn();
      const props = accessibleActions(
        [{ name: 'editWeight', label: 'Edit weight', run: jest.fn() }],
        defaultAction
      );

      expect(props.accessibilityActions).toEqual([
        { name: 'editWeight', label: 'Edit weight' },
        { name: 'activate' },
      ]);
      expect(props.onAccessibilityTap).toBeUndefined();
      props.onAccessibilityAction?.(event('activate'));
      expect(defaultAction).toHaveBeenCalledTimes(1);
    });

    it('answers every name it declares', () => {
      const run = jest.fn();
      const defaultAction = jest.fn();
      const props = accessibleActions([{ name: 'editWeight', run }], defaultAction);
      const declared = (props.accessibilityActions ?? []).map((action) => action.name);

      for (const name of declared) props.onAccessibilityAction?.(event(name));
      expect(run).toHaveBeenCalledTimes(1);
      expect(defaultAction).toHaveBeenCalledTimes(1);
    });
  });

  it('declares nothing when there are no actions and no default action', () => {
    const props = accessibleActions(undefined);

    expect(props.accessibilityActions).toBeUndefined();
    expect(props.onAccessibilityAction).toBeUndefined();
    expect(props.onAccessibilityTap).toBeUndefined();
  });
});
