/**
 * The paper menu drawn in place: its anchor, a dismiss target and its content while it is visible. The real menu
 * draws in a portal after a measured open, which the layer tests cover; a test that only needs the
 * rows of a menu reaches them through this.
 */
import React from 'react';
import { Pressable } from 'react-native';

export function paperWithInlineMenu() {
  const actual = jest.requireActual('react-native-paper');
  const Menu = ({
    visible,
    onDismiss,
    anchor,
    children,
  }: {
    visible: boolean;
    onDismiss: () => void;
    anchor: React.ReactNode;
    children: React.ReactNode;
  }) => (
    <>
      {anchor}
      {visible ? <Pressable testID="menu-dismiss" onPress={onDismiss} /> : null}
      {visible ? children : null}
    </>
  );
  return { ...actual, Menu };
}

/** The context-menu module with its popup open gate lifted, so an open shows at once. */
export function contextMenuOpenAtOnce() {
  return { ...jest.requireActual('@/shared/ui/ContextMenu'), useOpenAllowed: () => true };
}
