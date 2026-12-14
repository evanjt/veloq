// A figure with its label, an optional change against a comparison and an optional drawn trend,
// and the strip that lays the tiles of a page side by side.

import type { ReactNode } from 'react';

const MINUS = '−';

export type StatDelta = {
  /** The change since the comparison, in the figure's own unit. */
  change: number;
  /** What the change is against, such as "vs last week". */
  label: string;
  /** Writes the size of the change in the figure's unit, given without its sign. */
  size?: (magnitude: number) => string;
};

/** A change written with its sign, and whether it rose, fell or held. */
export function deltaText(change: number, size?: (magnitude: number) => string) {
  const magnitude = Math.abs(change);
  const shown = size ? size(magnitude) : magnitude.toFixed(1);
  const flat = size ? change === 0 : Number(shown) === 0;
  if (flat) return { trend: 'flat', text: shown };
  return change > 0
    ? { trend: 'up', text: `+${shown}` }
    : { trend: 'down', text: `${MINUS}${shown}` };
}

export function StatTile(props: {
  label: string;
  value: string | null;
  delta?: StatDelta | undefined;
  /** A status label beside the figure, such as a zone badge. */
  badge?: ReactNode;
  /** A note under the figure when there is no drawn trend. */
  note?: string | undefined;
  /** A drawn trend, such as a `<Sparkline>`. */
  trend?: ReactNode;
}) {
  const delta = props.delta ? deltaText(props.delta.change, props.delta.size) : null;
  return (
    <div data-kit="stat-tile">
      <p data-kit="stat-label" data-part="label">
        {props.label}
      </p>
      <p data-kit="stat-value" data-part="value">
        {props.value ?? '–'}
      </p>
      {props.badge ? <div data-part="badge">{props.badge}</div> : null}
      {props.delta && delta ? (
        <p data-kit="stat-delta" data-trend={delta.trend}>
          {delta.text} {props.delta.label}
        </p>
      ) : null}
      {props.trend ? props.trend : props.note ? <p data-kit="stat-note">{props.note}</p> : null}
    </div>
  );
}

/** Four to eight tiles in one row, wrapping as the page narrows. */
export function StatStrip(props: {
  children: ReactNode;
  id?: string;
  label: string;
  /** One line per tile: label, figure and note side by side, for a strip above a list. */
  line?: boolean;
}) {
  const tiles = Array.isArray(props.children) ? props.children : [props.children];
  return (
    <ul
      id={props.id}
      data-kit="stat-strip"
      aria-label={props.label}
      data-line={props.line || undefined}
    >
      {tiles.filter(Boolean).map((tile, at) => (
        <li key={at}>{tile}</li>
      ))}
    </ul>
  );
}
