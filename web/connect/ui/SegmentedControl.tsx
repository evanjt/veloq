// A single-choice group drawn as joined segments, the web form of the app's ToggleButton, from
// the component kit's joined buttons. The chosen segment carries `aria-pressed` and a filled
// ground, so the choice is readable without colour.

import { Button as KitButton } from '@mantine/core';

export type Segment<T extends string> = { value: T; label: string };

export function SegmentedControl<T extends string>(props: {
  id?: string;
  label: string;
  value: T;
  options: readonly Segment<T>[];
  onChange: (value: T) => void;
  /** A class the page names for its own layout rules; the kit's class stays. */
  className?: string;
  /** The segments share the row's width equally. */
  fill?: boolean;
}) {
  // The group draws a plain element, which takes an id the kit's props do not name.
  const identity: object = props.id === undefined ? {} : { id: props.id };
  return (
    <KitButton.Group
      {...identity}
      className={props.className}
      data-kit="segmented"
      data-fill={props.fill || undefined}
      aria-label={props.label}
    >
      {props.options.map((option) => (
        <KitButton
          key={option.value}
          size="xs"
          variant={option.value === props.value ? 'filled' : 'default'}
          aria-pressed={option.value === props.value}
          onClick={() => props.onChange(option.value)}
        >
          {option.label}
        </KitButton>
      ))}
    </KitButton.Group>
  );
}
