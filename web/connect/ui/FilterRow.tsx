// The filter row of a list of activities, wherever that list is drawn: the text filter, the
// period, one chip per sport family with its count, and More filters for the bounds that take a
// value. One component, with the fields the list it filters takes; the page keeps each value in
// the address.

import { useRef, type ReactNode } from 'react';

import { Chip, ChipGroup } from './Chip';
import { Popover } from './Popover';
import { useRoving } from './roving';

export type FamilyChip = {
  key: string;
  label: string;
  count: number;
  selected: boolean;
  onToggle: () => void;
};

export function FilterRow(props: {
  id?: string;
  /** Names the row as a search landmark, when the page has no other. */
  label?: string;
  /** The text filter, first in the row. */
  search?: ReactNode;
  /** The period picker. */
  period?: ReactNode;
  /** The sport families, or null while the phone has not answered their counts. */
  families?: { label: string; chips: readonly FamilyChip[] } | null;
  /** A tighter chip, for a row in a narrow pane. */
  compact?: boolean;
  /** The bounds behind More filters. */
  more?: { label: string; trigger: string; content: ReactNode };
}) {
  const row = useRef<HTMLDivElement>(null);
  useRoving(row);
  return (
    <div
      ref={row}
      id={props.id}
      data-kit="filter-row"
      data-roving
      role="search"
      aria-label={props.label}
    >
      {props.search}
      {props.period}
      {props.families ? (
        <ChipGroup label={props.families.label}>
          {props.families.chips.map((chip) => (
            <Chip
              key={chip.key}
              compact={props.compact === true}
              count={chip.count}
              selected={chip.selected}
              onToggle={chip.onToggle}
            >
              {chip.label}
            </Chip>
          ))}
        </ChipGroup>
      ) : null}
      {props.more ? (
        <Popover label={props.more.label} trigger={props.more.trigger} size="sm">
          {props.more.content}
        </Popover>
      ) : null}
    </div>
  );
}
