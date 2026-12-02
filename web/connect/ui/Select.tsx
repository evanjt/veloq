// A native select with a visible label, drawn by the component kit, so it keeps the platform's
// keyboard and screen reader behaviour.

import { NativeSelect } from '@mantine/core';

export type SelectOption = { value: string; label: string };

export function Select(props: {
  id?: string;
  hideLabel?: boolean;
  label: string;
  value: string;
  options: readonly SelectOption[];
  onChange: (value: string) => void;
  disabled?: boolean;
  /** The label in a column to the left of the control, for a settings form. */
  beside?: boolean;
  /** The reason the last change was refused, shown under the control and read as an alert. */
  error?: string | null;
}) {
  return (
    <NativeSelect
      id={props.id}
      wrapperProps={{ 'data-kit': 'field', 'data-beside': props.beside || undefined }}
      label={props.hideLabel ? undefined : props.label}
      aria-label={props.hideLabel ? props.label : undefined}
      data={props.options.map((option) => ({ value: option.value, label: option.label }))}
      value={props.value}
      {...(props.disabled === undefined ? {} : { disabled: props.disabled })}
      error={props.error || undefined}
      errorProps={{ role: 'alert' }}
      onChange={(event) => props.onChange(event.currentTarget.value)}
    />
  );
}
