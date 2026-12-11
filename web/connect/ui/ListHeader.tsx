// The one head of a list pane, shared by every page that sets a list beside a map: the filter row
// where the page puts it there, the views the list switches between, then the count line. The
// count line is the table's own bar, so the count, the Columns control and the selection's bulk
// actions sit in one row under the filters.

import type { ReactNode } from 'react';

export function ListHeader(props: {
  /** A class the page names for its own layout rules, such as the pane's padding. */
  className?: string | undefined;
  /** The filter row, when the page keeps its filters in the list pane. */
  filter?: ReactNode;
  /** The views the list switches between, and any control that acts on the pane itself. */
  views?: ReactNode;
  /** The count line: what the list holds, and the controls that act on the list. */
  children: ReactNode;
}) {
  return (
    <div className={props.className} data-kit="list-header" data-testid="list-header">
      {props.filter ? <div data-kit="list-header-filter">{props.filter}</div> : null}
      {props.views ? <div data-kit="list-header-views">{props.views}</div> : null}
      <div data-kit="list-count-line">{props.children}</div>
    </div>
  );
}
