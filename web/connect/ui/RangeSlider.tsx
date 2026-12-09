// A slider with two thumbs, drawn by the component kit. Each thumb is a slider of its own, named
// and moved by the arrow keys, and the value is the pair of its two positions.
//
// When both thumbs sit on one value the kit draws To on top, so a press there always reaches To.
// While the pointer is over the slider at such a value, the thumb on the other side of the pointer
// is turned off for hit testing: the pointer at or left of the shared thumb's centre reaches From,
// and the pointer right of it reaches To. The kit's own tie-break in the track takes From too.
//
// Only the map's timeline draws a slider, so the slider's stylesheet loads with it.

import { useLayoutEffect, useRef } from 'react';
import { RangeSlider as KitRangeSlider } from '@mantine/core';

import { useSheet } from '../sheets';

export type Range = readonly [number, number];

/** Turns the thumb at `index` off for hit testing, or both on when `index` is null. */
function reachThumb(slider: HTMLElement | null, index: 0 | 1 | null) {
  slider?.querySelectorAll<HTMLElement>('[role="slider"]').forEach((thumb, at) => {
    thumb.style.pointerEvents = at === index ? 'none' : '';
  });
}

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
  const slider = useRef<HTMLDivElement>(null);
  const shared = props.value[0] === props.value[1];
  const styled = useSheet('slider');
  useLayoutEffect(() => {
    if (!shared) reachThumb(slider.current, null);
  }, [shared, styled]);
  if (!styled) return null;
  return (
    <KitRangeSlider
      ref={slider}
      className={props.className}
      data-kit="range-slider"
      onPointerMove={(event) => {
        if (!shared) return;
        const from = slider.current?.querySelector<HTMLElement>('[role="slider"]');
        if (!from) return;
        const box = from.getBoundingClientRect();
        reachThumb(slider.current, event.clientX <= box.left + box.width / 2 ? 1 : 0);
      }}
      onPointerLeave={() => reachThumb(slider.current, null)}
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
