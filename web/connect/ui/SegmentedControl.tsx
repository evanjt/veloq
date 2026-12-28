// A single-choice group drawn as a track with a raised thumb under the chosen segment. It is a
// radio group: the group is named by a visible label (`hideLabel` keeps the name for assistive
// technology only), the chosen segment is `aria-checked`, and the arrow keys move the choice. A
// segment may be disabled with a reason, which it carries as its title; the arrows pass over it.

import { useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';

export type Segment<T extends string> = {
  value: T;
  label: string;
  /** The segment cannot be chosen. */
  disabled?: boolean;
  /** Why a disabled segment cannot be chosen. */
  reason?: string;
};

export function SegmentedControl<T extends string>(props: {
  id?: string;
  label: string;
  /** Keep the label for assistive technology and draw none, for a group whose options explain themselves. */
  hideLabel?: boolean;
  value: T;
  options: readonly Segment<T>[];
  onChange: (value: T) => void;
  /** A class the page names for its own layout rules; the kit's class stays. */
  className?: string;
  /** The segments share the row's width equally. */
  fill?: boolean;
}) {
  const labelId = useId();
  const group = useRef<HTMLDivElement>(null);
  // Inside a roving row the row moves focus and this control only chooses on Space and Enter.
  const [inRow, setInRow] = useState(false);
  useLayoutEffect(() => {
    const node = group.current;
    setInRow(typeof node?.closest === 'function' && node.closest('[data-roving]') != null);
  }, []);
  const chosen = props.options.findIndex((option) => option.value === props.value);
  const move = (event: KeyboardEvent, from: number) => {
    const step =
      event.key === 'ArrowRight' || event.key === 'ArrowDown'
        ? 1
        : event.key === 'ArrowLeft' || event.key === 'ArrowUp'
          ? -1
          : 0;
    if (inRow || step === 0 || props.options.length === 0) return;
    event.preventDefault();
    const count = props.options.length;
    let next: Segment<T> | undefined;
    for (let moved = 1; moved < count && !next; moved += 1) {
      const candidate = props.options[(from + step * moved + count * moved) % count];
      if (candidate && !candidate.disabled) next = candidate;
    }
    if (!next) return;
    props.onChange(next.value);
    const buttons = group.current?.querySelectorAll<HTMLElement>('[role="radio"]');
    buttons?.[props.options.indexOf(next)]?.focus();
  };
  // The group draws a plain element, which takes an id the kit's props do not name.
  const identity: object = props.id === undefined ? {} : { id: props.id };
  return (
    <>
      {props.hideLabel ? null : (
        <span id={labelId} data-kit="control-label">
          {props.label}
        </span>
      )}
      <div
        {...identity}
        ref={group}
        role="radiogroup"
        className={props.className}
        data-kit="segmented"
        data-fill={props.fill || undefined}
        {...(props.hideLabel ? { 'aria-label': props.label } : { 'aria-labelledby': labelId })}
      >
        {props.options.map((option, at) => {
          const on = option.value === props.value;
          return (
            <button
              key={option.value}
              type="button"
              role="radio"
              aria-checked={on}
              disabled={option.disabled}
              title={option.disabled ? option.reason : undefined}
              tabIndex={inRow ? undefined : on || (chosen === -1 && at === 0) ? 0 : -1}
              onClick={() => {
                if (!option.disabled) props.onChange(option.value);
              }}
              onKeyDown={(event) => move(event, at)}
            >
              {option.label}
            </button>
          );
        })}
      </div>
    </>
  );
}
