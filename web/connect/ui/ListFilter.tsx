// A list's filter field for the table toolbar or a page header: a funnel, a field labelled as a
// filter, a clear button once it holds text, and the "N of M" count in a polite live region
// unless the list's count line says it. It is the one control a collection page filters its rows
// with; the page keeps the text in the address. The field is the component kit's.

import { CloseButton, TextInput } from '@mantine/core';

import type { FilterCount } from './filterText';

export type ListFilterProps = {
  id?: string;
  /** Names the field for assistive technology and is its placeholder: "Filter activities". */
  label: string;
  clearLabel: string;
  value: string;
  onChange: (value: string) => void;
  /**
   * Null while the phone has not answered, so the count never reads as a zero it was never given.
   * Left out where the list's count line says the count instead.
   */
  count?: FilterCount | null;
  countText?: (count: FilterCount) => string;
  /** False when the page already draws one search landmark, so the table adds no second. */
  landmark?: boolean;
};

function Funnel() {
  return (
    <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true" focusable="false">
      <path
        d="M2 3h12l-4.5 5.5V13l-3-1.5V8.5z"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.4"
      />
    </svg>
  );
}

export function ListFilter(props: ListFilterProps) {
  return (
    <div
      data-kit="list-filter"
      role={props.landmark === false ? undefined : 'search'}
      aria-label={props.landmark === false ? undefined : props.label}
    >
      <TextInput
        id={props.id}
        wrapperProps={{ 'data-kit': 'filter-box' }}
        type="search"
        size="xs"
        aria-label={props.label}
        placeholder={props.label}
        value={props.value}
        onChange={(event) => props.onChange(event.currentTarget.value)}
        leftSection={<Funnel />}
        rightSection={
          props.value === '' ? undefined : (
            <CloseButton
              size="sm"
              aria-label={props.clearLabel}
              onClick={() => props.onChange('')}
            />
          )
        }
      />
      {props.countText ? (
        <span data-kit="filter-count" aria-live="polite">
          {props.count ? props.countText(props.count) : ''}
        </span>
      ) : null}
    </div>
  );
}
