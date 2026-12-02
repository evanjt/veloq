// The map's timeline: one two-thumb slider over the library's days, with a tick for each month
// that holds an activity. The thumbs are the kit's, so each is a slider of its own and each is
// the pointer's target at its centre, including when both sit on one day.

import { RangeSlider } from '../ui';
import { monthLabel } from './view';

/** Up to this many months every tick is named; past it only January is. */
const MONTHS_NAMED = 14;

export type TimelineMark = { month: string; position: number; active: boolean };

export function MapTimeline(props: {
  label: string;
  thumbLabels: readonly [string, string];
  dayCount: number;
  since: number;
  until: number;
  dayAt: (index: number) => string;
  marks: readonly TimelineMark[];
  locale: string;
  disabled: boolean;
  onScrub: (since: number, until: number) => void;
}) {
  return (
    <div className="map-timeline-track">
      <ol className="map-months" aria-hidden="true">
        {props.marks.map((mark) => (
          <li
            key={mark.month}
            data-active={mark.active || undefined}
            style={{ left: `${mark.position * 100}%` }}
          >
            <span>{monthLabel(mark.month, props.locale, props.marks.length > MONTHS_NAMED)}</span>
          </li>
        ))}
      </ol>
      <RangeSlider
        className="map-timeline-slider"
        label={props.label}
        min={0}
        max={props.dayCount}
        step={1}
        value={[props.since, props.until]}
        onChange={([since, until]) => props.onScrub(since, until)}
        thumbLabels={props.thumbLabels}
        valueText={props.dayAt}
        disabled={props.disabled}
      />
    </div>
  );
}
