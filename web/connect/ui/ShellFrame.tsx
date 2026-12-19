// The page's frame, drawn by the component kit's app shell: a header across the top, a navbar down
// the side whose width follows whether it is collapsed, and one main pane that fills the rest. The
// kit places the header and the navbar and offsets the pane by what they take. A frame with no
// navbar gives the pane the whole width.

import { AppShell } from '@mantine/core';
import type { ReactNode } from 'react';

export function ShellFrame(props: {
  header: ReactNode;
  /** Absent until there is a page to navigate. */
  navbar?: ReactNode | undefined;
  collapsed: boolean;
  /** The pane's own wrapper, which scrolls and is where focus lands from the skip link. */
  children: ReactNode;
  /** Drawn before the frame's panes, such as a skip link. */
  before?: ReactNode | undefined;
}) {
  return (
    <AppShell
      id="shell"
      data-testid="connect-frame"
      header={{ height: 'var(--web-layout-topbar)' }}
      {...(props.navbar
        ? {
            navbar: {
              width: props.collapsed
                ? 'var(--web-layout-sidebar-collapsed)'
                : 'var(--web-layout-sidebar)',
              breakpoint: 0,
            },
          }
        : {})}
    >
      {props.before}
      <AppShell.Header component="div">{props.header}</AppShell.Header>
      {props.navbar ? <AppShell.Navbar component="div">{props.navbar}</AppShell.Navbar> : null}
      <AppShell.Main>{props.children}</AppShell.Main>
    </AppShell>
  );
}
