// A filter chip: a toggle that is on or off, drawn by the kit as a tonal pill and never as a
// button variant, so it does not read as an action. The on state carries a check mark and
// `aria-pressed` besides the ground colour. A chip given a count draws it as a muted badge and
// is not offered at zero unless it is on.

import { Group } from '@mantine/core';
import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';

import { useRoving } from './roving';

export function Chip(props: {
  selected: boolean;
  onToggle: () => void;
  /** A chip given a `count` reads its label then the count, as drawn: the name is the visible text. */
  children: ReactNode;
  disabled?: boolean;
  /** A class the page names for its own layout rules. */
  className?: string;
  /** A short chip for a dense panel: the height comes from `--ui-chip-min-height`. */
  compact?: boolean;
  /** How many items the chip's choice holds; a chip at zero that is off is not drawn. */
  count?: number;
}) {
  if (props.count === 0 && !props.selected) return null;
  return (
    <button
      type="button"
      className={props.className}
      data-kit="chip"
      data-selected={props.selected || undefined}
      data-compact={props.compact || undefined}
      aria-pressed={props.selected}
      disabled={props.disabled}
      onClick={props.onToggle}
    >
      {props.selected ? (
        <span data-kit="chip-mark" aria-hidden="true">
          ✓
        </span>
      ) : null}
      {props.children}
      {props.count === undefined ? null : (
        <>
          {' '}
          <span data-kit="chip-count">{props.count}</span>
        </>
      )}
    </button>
  );
}

/** A group on its own is one tab stop moved by the arrows; inside a roving row it joins the row. */
export function ChipGroup(props: { label: string; children: ReactNode }) {
  const group = useRef<HTMLDivElement>(null);
  const [alone, setAlone] = useState(false);
  useLayoutEffect(() => {
    setAlone(group.current?.parentElement?.closest('[data-roving]') === null);
  }, []);
  useRoving(group, alone);
  return (
    <Group
      ref={group}
      role="group"
      aria-label={props.label}
      data-kit="chips"
      data-roving={alone || undefined}
      gap="var(--web-space-xs-plus)"
    >
      {props.children}
    </Group>
  );
}
