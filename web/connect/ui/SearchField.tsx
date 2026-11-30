// A search box with a label, a clear button once it holds text, and `type="search"` for the
// platform's own affordances. The field is the component kit's.

import { CloseButton, TextInput } from '@mantine/core';

export function SearchField(props: {
  id?: string;
  label: string;
  clearLabel: string;
  value: string;
  placeholder?: string;
  onChange: (value: string) => void;
}) {
  return (
    <TextInput
      id={props.id}
      wrapperProps={{ 'data-kit': 'field' }}
      type="search"
      label={props.label}
      placeholder={props.placeholder}
      value={props.value}
      onChange={(event) => props.onChange(event.currentTarget.value)}
      rightSection={
        props.value === '' ? undefined : (
          <CloseButton size="sm" aria-label={props.clearLabel} onClick={() => props.onChange('')} />
        )
      }
    />
  );
}
