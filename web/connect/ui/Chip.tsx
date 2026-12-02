// A filter chip: a toggle that is on or off, drawn by the kit as a tonal pill and never as a
// button variant, so it does not read as an action. The on state carries a check mark and
// `aria-pressed` besides the ground colour. A chip given a count draws it as a muted badge and
// is not offered at zero unless it is on.

import { Group } from '@mantine/core';
import type { ReactNode } from 'react';

export function Chip(props: {
  selected: boolean;
  onToggle: () => void;
  /** A chip given a `count` takes a text label, which the count is read out after. */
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
      {...(props.count === undefined || typeof props.children !== 'string'
        ? {}
        : { 'aria-label': `${props.children}, ${props.count}` })}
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
        <span data-kit="chip-count" aria-hidden="true">
          {props.count}
        </span>
      )}
    </button>
  );
}

export function ChipGroup(props: { label: string; children: ReactNode }) {
  return (
    <Group role="group" aria-label={props.label} data-kit="chips" gap="var(--space-xs-plus)">
      {props.children}
    </Group>
  );
}
