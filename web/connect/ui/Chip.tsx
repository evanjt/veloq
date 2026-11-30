// A filter chip: a toggle that is on or off, drawn by the component kit. The on state carries a
// check mark and `aria-pressed` besides the ground colour.

import { Button as KitButton, Group } from '@mantine/core';
import type { ReactNode } from 'react';

export function Chip(props: {
  selected: boolean;
  onToggle: () => void;
  children: ReactNode;
  disabled?: boolean;
  /** A class the page names for its own layout rules. */
  className?: string;
  /** A short chip for a dense panel: the height comes from `--ui-chip-min-height`. */
  compact?: boolean;
}) {
  return (
    <KitButton
      className={props.className}
      data-kit="chip"
      variant={props.selected ? 'light' : 'default'}
      size="xs"
      radius="xl"
      aria-pressed={props.selected}
      data-compact={props.compact || undefined}
      {...(props.disabled === undefined ? {} : { disabled: props.disabled })}
      onClick={props.onToggle}
      leftSection={props.selected ? <span aria-hidden="true">✓</span> : undefined}
    >
      {props.children}
    </KitButton>
  );
}

export function ChipGroup(props: { label: string; children: ReactNode }) {
  return (
    <Group role="group" aria-label={props.label} data-kit="chips" gap="var(--space-xs-plus)">
      {props.children}
    </Group>
  );
}
