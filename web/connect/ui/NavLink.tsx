// A navigation link drawn by the component kit: an address, a glyph and a label. The current page
// is marked with `aria-current`, which assistive technology reads and the sidebar styles from.

import { NavLink as KitNavLink } from '@mantine/core';
import type { ReactNode } from 'react';

export function NavLink(props: {
  href: string;
  label: ReactNode;
  icon: ReactNode;
  current: boolean;
  /** Names the entry in a test and in the address-to-page table. */
  tab?: string;
  /** Shown as the browser's tooltip, for a link whose label is hidden. */
  title?: string | undefined;
  /** The keys that open the link, drawn at its right and named to assistive technology. */
  keys?: string | undefined;
}) {
  return (
    <KitNavLink
      href={props.href}
      label={props.label}
      leftSection={props.icon}
      rightSection={
        props.keys ? (
          <span className="chord" aria-hidden="true">
            {props.keys}
          </span>
        ) : undefined
      }
      aria-keyshortcuts={props.keys}
      active={props.current}
      aria-current={props.current ? 'page' : undefined}
      data-tab={props.tab}
      title={props.title}
    />
  );
}
