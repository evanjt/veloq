// A slider with one thumb, drawn by the component kit: named, moved by the arrow keys, and
// reporting both every move and the value it is let go at, so a page that runs work on a value
// asks once per release rather than once per step.
//
// Its stylesheet is the range slider's, loaded with the chunk of a page that draws one.

import { Slider as KitSlider } from '@mantine/core';

import { useSheet } from '../sheets';

export function Slider(props: {
  label: string;
  min: number;
  max: number;
  step?: number;
  value: number;
  /** Every move of the thumb. */
  onChange: (value: number) => void;
  /** The value the thumb was let go at, by the pointer or a key. */
  onChangeEnd: (value: number) => void;
  valueText?: (value: number) => string;
  disabled?: boolean;
  id?: string;
  /** A thin track and a small thumb, for a slider that sits under a value. */
  slim?: boolean;
}) {
  const text = props.valueText;
  const styled = useSheet('slider');
  if (!styled) return null;
  return (
    <KitSlider
      id={props.id}
      data-kit="slider"
      data-slim={props.slim || undefined}
      // The kit writes both sizes inline on the root, so a stylesheet rule cannot change them.
      {...(props.slim ? { size: 'var(--web-space-xs)', thumbSize: '0.875rem' } : {})}
      thumbLabel={props.label}
      min={props.min}
      max={props.max}
      step={props.step ?? 1}
      value={props.value}
      onChange={props.onChange}
      onChangeEnd={props.onChangeEnd}
      label={text ? (value) => text(value) : null}
      {...(text ? { thumbValueText: (value: number) => text(value) } : {})}
      {...(props.disabled === undefined ? {} : { disabled: props.disabled })}
    />
  );
}
