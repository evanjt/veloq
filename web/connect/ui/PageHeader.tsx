// The one row under the top bar of a list or analysis page. The page's filter row or scope bar
// sits at the left. At the right come the Views control, one primary action and a More menu, in
// that order, each left out when the page has none. The More menu's items are offered to the
// command palette while the page is mounted.

import { useRef, type ReactNode } from 'react';

import { usePageActionsRegistered } from '../paletteActions';
import { useRoving } from './roving';
import { Menu, type MenuItem } from './Menu';
import { orderedMenu, type MenuGroups } from './menuGroups';

export function PageHeader(props: {
  /** The filter row or scope bar. */
  start?: ReactNode;
  /** The saved views control. */
  views?: ReactNode;
  /** The page's one primary action. */
  primary?: ReactNode;
  more?: { label: string; trigger: string; groups: MenuGroups };
  /** The accessible name of the controls at the right, a toolbar. */
  label?: string;
}) {
  const end = useRef<HTMLDivElement>(null);
  useRoving(end);
  const items: readonly MenuItem[] = props.more ? orderedMenu(props.more.groups) : [];
  usePageActionsRegistered(
    items
      .filter((item) => !item.disabled)
      .map((item) => ({ id: item.id, label: item.label, run: item.onSelect }))
  );
  const hasEnd = props.views || props.primary || (props.more && items.length > 0);
  return (
    <header data-kit="page-header">
      {props.start ? <div data-kit="page-header-start">{props.start}</div> : null}
      {hasEnd ? (
        <div
          ref={end}
          data-kit="page-header-end"
          data-roving
          role="toolbar"
          aria-label={props.label}
        >
          {props.views}
          {props.primary}
          {props.more && items.length > 0 ? (
            <Menu label={props.more.label} trigger={props.more.trigger} items={items} size="sm" />
          ) : null}
        </div>
      ) : null}
    </header>
  );
}

/** The preview pane of the list pattern: the page's own id and label on a landmark that keeps its width. */
export function PreviewFrame(props: { id: string; label: string; children?: ReactNode }) {
  return (
    <aside id={props.id} aria-label={props.label} data-kit="preview-frame">
      {props.children}
    </aside>
  );
}
