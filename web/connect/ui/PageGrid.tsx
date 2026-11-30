// The grid a page lays its cards on. Tracks are at least 480 px wide and share the width, so
// every card runs to the right edge; the grid stops growing at 2000 px and sits at the left. A
// card may span two tracks, which the stylesheet honours only where two tracks tile the row.

import type { ReactNode } from 'react';

export function PageGrid(props: { children: ReactNode; id?: string; className?: string }) {
  return (
    <div id={props.id} className={props.className} data-kit="page-grid">
      {props.children}
    </div>
  );
}

export function GridCell(props: { children: ReactNode; span?: 1 | 2 }) {
  return (
    <div data-kit="grid-cell" data-span={props.span === 2 ? 2 : undefined}>
      {props.children}
    </div>
  );
}
