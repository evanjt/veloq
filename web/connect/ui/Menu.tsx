// A button menu and a right-click context menu, both drawn by the component kit. Arrow keys, Home
// and End move between items, Enter or Space chooses one, Escape closes the menu and returns
// focus to what opened it.

import { Menu as KitMenu } from '@mantine/core';
import { Fragment, useState, type ReactNode } from 'react';

import { Button, type ButtonSize } from './Button';
import { Icon } from './IconButton';

export type MenuItem = {
  id: string;
  label: string;
  /** Runs on a choice; an item with an `href` is also a link the browser follows. */
  onSelect: () => void;
  /** Makes the item a link to this address, which the browser can open in a new tab. */
  href?: string;
  disabled?: boolean;
  /** Why the item cannot be chosen, shown as its title. */
  hint?: string;
  /** A second line under the label, shown on the item itself. */
  note?: string;
  /** Makes the item a check: on or off, announced as such and marked with a tick when on. */
  checked?: boolean;
  /** Draws a divider above the item, where a group of items begins. */
  dividerBefore?: boolean;
};

function Items(props: { items: readonly MenuItem[] }) {
  return props.items.map((item) => (
    <Fragment key={item.id}>
      {item.dividerBefore ? <KitMenu.Divider /> : null}
      <KitMenu.Item
        {...(item.disabled === undefined ? {} : { disabled: item.disabled })}
        {...(item.href === undefined || item.disabled
          ? {}
          : { component: 'a' as const, href: item.href })}
        {...(item.hint === undefined ? {} : { title: item.hint })}
        {...(item.checked === undefined
          ? {}
          : {
              role: 'menuitemcheckbox',
              'aria-checked': item.checked,
              leftSection: (
                <span data-kit="menu-check" aria-hidden="true">
                  {item.checked ? '✓' : ''}
                </span>
              ),
            })}
        onClick={() => item.onSelect()}
      >
        {item.label}
        {item.note === undefined ? null : <span data-kit="menu-note">{item.note}</span>}
      </KitMenu.Item>
    </Fragment>
  ));
}

export function Menu(props: {
  label: string;
  trigger: ReactNode;
  items: readonly MenuItem[];
  size?: ButtonSize;
  /** The button shows it is working. */
  busy?: boolean;
  /** Opens or closes the menu from outside. When set, the owner holds the state. */
  open?: boolean;
  /** Called with each change the menu makes to its open state. */
  onOpenChange?: (open: boolean) => void;
}) {
  const [ownOpen, setOwnOpen] = useState(false);
  const controlled = props.open !== undefined;
  const open = props.open ?? ownOpen;
  const setOpen = (next: boolean) => {
    if (!controlled) setOwnOpen(next);
    props.onOpenChange?.(next);
  };
  return (
    <KitMenu opened={open} onChange={setOpen} position="bottom-start" returnFocus>
      <KitMenu.Target>
        <Button
          size={props.size ?? 'md'}
          aria-haspopup="menu"
          aria-expanded={open}
          {...(props.busy ? { busy: true } : {})}
        >
          {props.trigger}
          <Icon name="caret" size={16} data-kit="menu-caret" />
        </Button>
      </KitMenu.Target>
      <KitMenu.Dropdown aria-label={props.label}>
        <Items items={props.items} />
      </KitMenu.Dropdown>
    </KitMenu>
  );
}

// A right-click menu drawn by the component kit. It opens at the pointer, through a zero-size
// anchor placed there, and the kit moves focus into it, steps with the arrow keys and closes on
// Escape or a choice.
export function ContextMenu(props: {
  label: string;
  items: readonly MenuItem[];
  children: ReactNode;
  /** A class on the wrapper, for a page whose layout needs it out of the way. */
  className?: string;
  /** The wrapper takes no box of its own, so what it holds keeps its place in the page. */
  bare?: boolean;
  /** Asked before a right-click opens the menu; when false the browser's own menu is left alone. */
  when?: (target: EventTarget | null) => boolean;
}) {
  const [at, setAt] = useState<{ left: number; top: number } | null>(null);
  return (
    <div
      className={props.className}
      data-kit="context-wrap"
      data-bare={props.bare || undefined}
      onContextMenu={(event) => {
        if (props.when && !props.when(event.target)) return;
        event.preventDefault();
        setAt({ left: event.clientX, top: event.clientY });
      }}
    >
      {props.children}
      <KitMenu
        opened={at !== null}
        onChange={(open) => !open && setAt(null)}
        position="bottom-start"
        withinPortal={false}
        returnFocus
        aria-label={props.label}
      >
        <KitMenu.Target>
          <span aria-hidden="true" data-kit="context-anchor" style={at ?? undefined} />
        </KitMenu.Target>
        <KitMenu.Dropdown aria-label={props.label}>
          <Items items={props.items} />
        </KitMenu.Dropdown>
      </KitMenu>
    </div>
  );
}
