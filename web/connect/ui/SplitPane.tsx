// Two panes with a draggable divider. Dragging resizes the first pane, a
// double-click resets it, the arrow keys nudge it, and the width is kept per
// browser under `storageKey`. Widths are pixels at the default root size and are drawn as rem, so
// they follow the text size; a drag is read from screen pixels at the root size now in force. `fill` gives it the height of its parent, and `stackBelow` puts the
// second pane under the first, without the divider, when the content pane is narrower than that
// many pixels. `collapsed` hides the first pane and the divider and gives the second the whole width.

import { useState, type KeyboardEvent, type PointerEvent, type ReactNode } from 'react';

import {
  browserStorage,
  clampWidth,
  dividerKey,
  draggedWidth,
  loadWidth,
  saveWidth,
  type PaneStorage,
} from './behaviour';
import { DEFAULT_ROOT_PX, fromScreenPx, remLength, rootFontPx } from './rootSize';

const KEY_STEP = 16;

export function SplitPane(props: {
  label: string;
  storageKey: string;
  /** The width of the first pane, and the least and most a drag or key reaches, in rem. */
  defaultRem: number;
  minRem: number;
  maxRem: number;
  first: ReactNode;
  second: ReactNode;
  storage?: PaneStorage | null;
  fill?: boolean;
  stackBelow?: 900 | 1100;
  collapsed?: boolean;
  /** Keeps a gap between the panes and lets a pane's content overflow its box. */
  spaced?: boolean;
}) {
  const { storageKey } = props;
  const defaultWidth = props.defaultRem * DEFAULT_ROOT_PX;
  const minWidth = props.minRem * DEFAULT_ROOT_PX;
  const maxWidth = props.maxRem * DEFAULT_ROOT_PX;
  const storage = props.storage === undefined ? browserStorage() : props.storage;
  const [width, setWidth] = useState(() =>
    loadWidth(storage, storageKey, defaultWidth, minWidth, maxWidth)
  );
  const [drag, setDrag] = useState<{ x: number; width: number } | null>(null);
  const keep = (next: number) => {
    setWidth(next);
    saveWidth(storage, storageKey, next);
  };
  function onKeyDown(event: KeyboardEvent) {
    const next = dividerKey(event.key, width, KEY_STEP, minWidth, maxWidth);
    if (next === null) return;
    event.preventDefault();
    keep(next);
  }
  return (
    <div
      data-kit="split"
      data-fill={props.fill || undefined}
      data-stack={props.stackBelow}
      data-collapsed={props.collapsed || undefined}
      data-spaced={props.spaced || undefined}
      style={{
        gridTemplateColumns: props.collapsed ? 'minmax(0, 1fr)' : `${remLength(width)} auto 1fr`,
      }}
    >
      <div data-kit="split-pane">{props.first}</div>
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label={props.label}
        aria-valuemin={minWidth}
        aria-valuemax={maxWidth}
        aria-valuenow={clampWidth(width, minWidth, maxWidth)}
        tabIndex={0}
        data-kit="split-divider"
        data-dragging={drag !== null || undefined}
        onPointerDown={(event: PointerEvent) => {
          event.currentTarget.setPointerCapture?.(event.pointerId);
          setDrag({ x: event.clientX, width });
        }}
        onPointerMove={(event: PointerEvent) => {
          if (drag)
            setWidth(
              draggedWidth(
                drag.width,
                0,
                fromScreenPx(event.clientX - drag.x, rootFontPx()),
                minWidth,
                maxWidth
              )
            );
        }}
        onPointerUp={(event: PointerEvent) => {
          if (!drag) return;
          keep(
            draggedWidth(
              drag.width,
              0,
              fromScreenPx(event.clientX - drag.x, rootFontPx()),
              minWidth,
              maxWidth
            )
          );
          setDrag(null);
        }}
        onDoubleClick={() => {
          setWidth(defaultWidth);
          saveWidth(storage, storageKey, null);
        }}
        onKeyDown={onKeyDown}
      />
      <div data-kit="split-pane">{props.second}</div>
    </div>
  );
}
