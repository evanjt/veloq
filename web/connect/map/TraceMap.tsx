// A trace on its basemap, the size of a list row or of the preview pane. The image comes from the
// one shared map that draws every trace; until it has drawn this one, and on a page with no
// renderer, the line is drawn bare on the base's ground in the same colours, so the square never
// changes size or colour family when the image arrives.

import { useMemo, type ReactNode } from 'react';

import { PREVIEW_MARK_RADIUS, THUMB, trackShape } from '../preview';
import { useMapStyle } from './MapControls';
import { pageAttribution, pageGround, pagePalette } from './base';
import { useTraceImage, type TraceSize } from './traceRenderer';

/** The line's casing and stroke in the box's units, the shared map's widths at the box's scale. */
const BARE_CASING = 3;
const BARE_LINE = 2;

export function TraceMap({
  track,
  size,
  label,
  placeholder = null,
}: {
  /** The engine's encoded line; empty when there is none. */
  track: string;
  size: TraceSize;
  /** The trace's accessible name; without one the trace is decoration beside its row's name. */
  label?: string;
  /** What stands in the trace's place when the line has fewer than two points; nothing if absent. */
  placeholder?: ReactNode;
}) {
  const { base } = useMapStyle();
  const shape = useMemo(() => (track ? trackShape(track) : null), [track]);
  const image = useTraceImage(shape ? { track, base, size } : null);
  if (!shape) return placeholder;
  const palette = pagePalette(base);
  const credit = pageAttribution(base);
  const square = (
    <div
      className={size === 'row' ? 'trace-map row-thumb' : 'trace-map'}
      data-size={size}
      data-base={base}
      style={{ backgroundColor: pageGround(base) }}
      title={credit}
      {...(label ? { role: 'img', 'aria-label': label } : { 'aria-hidden': true })}
    >
      {image ? (
        <img className="trace-image" src={image} alt="" />
      ) : (
        <svg className="trace-bare" viewBox={`0 0 ${THUMB} ${THUMB}`} aria-hidden="true">
          <path
            d={shape.path}
            className="trace-casing"
            stroke={palette.casing}
            strokeWidth={BARE_CASING}
          />
          <path
            d={shape.path}
            className="trace-line"
            stroke={palette.route}
            strokeWidth={BARE_LINE}
          />
          {size === 'pane' ? (
            <>
              <circle
                cx={shape.start[0]}
                cy={shape.start[1]}
                r={PREVIEW_MARK_RADIUS}
                fill={palette.start}
                stroke={palette.casing}
                className="trace-start"
              />
              <circle
                cx={shape.end[0]}
                cy={shape.end[1]}
                r={PREVIEW_MARK_RADIUS}
                fill={palette.ink}
                stroke={palette.casing}
                className="trace-end"
              />
            </>
          ) : null}
        </svg>
      )}
    </div>
  );
  // A row's square is too small to carry the credit, so its tooltip does; the pane prints it.
  if (size === 'row') return square;
  return (
    <figure className="trace-figure">
      {square}
      <figcaption className="trace-credit">{credit}</figcaption>
    </figure>
  );
}
