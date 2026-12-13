// Small controls the pages draw through the kit so no page renders a bare
// button or input: a text field, a checkbox, a switch, a chip-shaped disclosure
// button and a title button that opens a card. The text field, checkbox and
// switch are the component kit's.

import {
  Checkbox as KitCheckbox,
  Switch as KitSwitch,
  TextInput,
  type CheckboxProps,
  type SwitchProps,
  type TextInputProps,
} from '@mantine/core';
import type { ButtonHTMLAttributes, InputHTMLAttributes, ReactNode, Ref } from 'react';

type InputAttributes = Omit<
  InputHTMLAttributes<HTMLInputElement>,
  'className' | 'onChange' | 'size'
>;

export function TextField(
  props: InputAttributes & {
    label: string;
    hideLabel?: boolean;
    /** The label in a column to the left of the input, for a settings form. */
    beside?: boolean;
    /** `figure` takes the width of a whole value of a few digits, in any cell it sits in. */
    width?: 'figure';
    /** The label and a short right-aligned input on one line, the input at the end. */
    inline?: boolean;
    /** A unit shown at the end of the input, such as W or bpm. */
    unit?: string | undefined;
    inputRef?: Ref<HTMLInputElement>;
    onChange?: (value: string) => void;
    /** The reason the last change was refused, shown under the input and read as an alert. */
    error?: string | null;
  }
) {
  const { label, hideLabel, beside, inline, width, unit, inputRef, onChange, error, ...rest } =
    props;
  return (
    <TextInput
      {...(rest as TextInputProps)}
      ref={inputRef}
      wrapperProps={{
        'data-kit': 'field',
        'data-beside': beside || undefined,
        'data-inline': inline || undefined,
        'data-width': width,
        'data-unit': unit === undefined ? undefined : '',
      }}
      rightSection={unit === undefined ? undefined : <span data-kit="field-unit">{unit}</span>}
      rightSectionPointerEvents="none"
      error={error || undefined}
      errorProps={{ role: 'alert' }}
      label={hideLabel ? undefined : label}
      aria-label={hideLabel ? label : undefined}
      onChange={onChange ? (event) => onChange(event.currentTarget.value) : undefined}
    />
  );
}

export function Checkbox(
  props: Omit<InputHTMLAttributes<HTMLInputElement>, 'className' | 'type' | 'onChange' | 'size'> & {
    onChange: (checked: boolean) => void;
    /** The visible name beside the box. */
    label?: string;
  }
) {
  const { onChange, ...rest } = props;
  return (
    <KitCheckbox
      {...(rest as CheckboxProps)}
      onChange={(event) => onChange(event.currentTarget.checked)}
    />
  );
}

/** An on and off setting: a labelled checkbox read out as a switch. */
export function Switch(
  props: Omit<
    InputHTMLAttributes<HTMLInputElement>,
    'className' | 'type' | 'role' | 'onChange' | 'size'
  > & {
    label: string;
    onChange: (on: boolean) => void;
  }
) {
  const { label, onChange, ...rest } = props;
  return (
    <KitSwitch
      {...(rest as SwitchProps)}
      label={label}
      onChange={(event) => onChange(event.currentTarget.checked)}
    />
  );
}

/**
 * A heading's own button: it looks like the text it holds. Stretched, its overlay covers the
 * nearest positioned ancestor, so a click anywhere on that box activates it.
 */
export function TitleButton(
  props: Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'className' | 'type'> & {
    children: ReactNode;
    stretched?: boolean;
    /** Lays its children out on one line, spaced, with no frame. */
    inline?: boolean;
    /** Fills the button as a chip, for the one that marks the present. */
    marked?: boolean;
  }
) {
  const { stretched, inline, marked, ...rest } = props;
  return (
    <button
      {...rest}
      type="button"
      data-kit="title-button"
      data-stretched={stretched || undefined}
      data-inline={inline || undefined}
      data-marked={marked || undefined}
    />
  );
}

export function ChipButton(
  props: Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'className' | 'type'> & {
    ref?: Ref<HTMLButtonElement>;
    children: ReactNode;
  }
) {
  return <button {...props} type="button" className="chip" />;
}
