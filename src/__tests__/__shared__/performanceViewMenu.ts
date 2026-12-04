/**
 * The performance panel's view menu, driven as a pick from its list is: the
 * menu is a `SelectButton`, so a test reads its options and calls its change.
 */

import { act, type render } from '@testing-library/react-native';
import { SelectButton } from '@/shared/ui';

type Tree = Awaited<ReturnType<typeof render>>;

export const VIEW_MENU_ID = 'chart-view';

export function viewMenu(tree: Tree) {
  const menu = tree.UNSAFE_getAllByType(SelectButton).find((b) => b.props.testID === VIEW_MENU_ID);
  if (!menu) throw new Error('no view menu');
  return menu;
}

/** Whether the menu is drawn and lists the view. */
export function viewOffered(tree: Tree, view: string): boolean {
  const menu = tree
    .UNSAFE_queryAllByType(SelectButton)
    .find((b) => b.props.testID === VIEW_MENU_ID);
  return !!menu && (menu.props.options as { value: string }[]).some((o) => o.value === view);
}

/** The view the menu reads. */
export function shownView(tree: Tree): string {
  return viewMenu(tree).props.value as string;
}

export async function chooseView(tree: Tree, view: string) {
  if (!viewOffered(tree, view)) throw new Error(`the view menu offers no ${view}`);
  await act(async () => {
    viewMenu(tree).props.onChange(view);
  });
}
