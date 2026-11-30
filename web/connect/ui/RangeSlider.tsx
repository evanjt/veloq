// A slider with two thumbs, drawn by the component kit. Each thumb is a slider of its own, named
// and moved by the arrow keys, and the value is the pair of its two positions.

import { RangeSlider as KitRangeSlider } from '@mantine/core';

export type Range = readonly [number, number];

export function RangeSlider(props: {
  label: string;
  min: number;
  max: number;
  step?: number;
  value: Range;
  onChange: (value: Range) => void;
  thumbLabels: readonly [string, string];
  valueText?: (value: number) => string;
  disabled?: boolean;
  /** A class the page names for its own layout rules; the kit's class stays. */
  className?: string;
}) {
  const text = props.valueText;
  return (
    <KitRangeSlider
      className={props.className}
      data-kit="range-slider"
      aria-label={props.label}
      min={props.min}
      max={props.max}
      step={props.step ?? 1}
      minRange={0}
      value={[props.value[0], props.value[1]]}
      onChange={(next) => props.onChange([next[0], next[1]])}
      thumbFromLabel={props.thumbLabels[0]}
      thumbToLabel={props.thumbLabels[1]}
      label={text ? (value) => text(value) : null}
      {...(text ? { thumbValueText: (value: number) => text(value) } : {})}
      {...(props.disabled === undefined ? {} : { disabled: props.disabled })}
    />
  );
}
