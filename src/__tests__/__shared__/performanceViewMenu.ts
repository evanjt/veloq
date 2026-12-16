/**
 * The performance panel's view tabs, driven as a press on a segment is: a
 * test reads which views are drawn and enabled, and presses one.
 */

import { fireEvent, type render } from '@testing-library/react-native';

type Tree = Awaited<ReturnType<typeof render>>;

export const VIEW_TABS_ID = 'chart-view';

const VIEWS = ['scatter', 'histogram', 'delta'] as const;

/** Whether the tab for the view is drawn and can be chosen. */
export function viewOffered(tree: Tree, view: string): boolean {
  const tab = tree.queryByTestId(`${VIEW_TABS_ID}-${view}`);
  return tab !== null && tab.props.accessibilityState?.disabled !== true;
}

/** The view the tabs read as selected. */
export function shownView(tree: Tree): string {
  const shown = VIEWS.find(
    (view) =>
      tree.queryByTestId(`${VIEW_TABS_ID}-${view}`)?.props.accessibilityState?.selected === true
  );
  if (!shown) throw new Error('no view tab is selected');
  return shown;
}

export async function chooseView(tree: Tree, view: string) {
  if (!viewOffered(tree, view)) throw new Error(`the view tabs offer no ${view}`);
  await fireEvent.press(tree.getByTestId(`${VIEW_TABS_ID}-${view}`));
}

export const DIRECTION_TABS_ID = 'section-chart-direction';

/** The direction the tabs read as selected. */
export function shownDirection(tree: Tree): string {
  const shown = (['forward', 'reverse'] as const).find(
    (d) =>
      tree.queryByTestId(`${DIRECTION_TABS_ID}-${d}`)?.props.accessibilityState?.selected === true
  );
  if (!shown) throw new Error('no direction tab is selected');
  return shown;
}

/** Presses the direction that is not on show. */
export async function swapDirection(tree: Tree) {
  const other = shownDirection(tree) === 'forward' ? 'reverse' : 'forward';
  await fireEvent.press(tree.getByTestId(`${DIRECTION_TABS_ID}-${other}`));
}
