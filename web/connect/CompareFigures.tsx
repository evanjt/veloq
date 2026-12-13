// The reads a compared set is drawn from, and the figures drawn from them: one
// series on shared axes and the table of figures. The compare page and the
// activity page's comparison in place both read and draw through this file.

import { useEffect, useMemo, useRef, useState, type KeyboardEvent, type RefObject } from 'react';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';

import { CompareCurves } from './CompareCurves';
import { CompareTable } from './CompareTable';
import { lanesFor } from './charts/ActivityLanes';
import { compareLineColour, streamColour } from './charts/colours';
import { Lanes, type LaneSeries } from './charts/Lanes';
import { useWidth } from './charts/useSize';
import {
  cardOfRecord,
  compareLanes,
  compareSeriesAsk,
  COMPARE_SERIES,
  gridPoints,
  steppedLit,
  type CompareAxis,
  type CompareLanes,
  type CompareTab,
  type CompareType,
  type CompareView,
  type Compared,
  type Pass,
  type RecordFacts,
} from './compare';
import type { Detail } from './feedReads';
import { attemptTime, distanceUnit, distanceValue } from './format';
import type { LatLng } from './fit';
import { geoText, trackPositions } from './map/activityLayers';
import type { Methods } from './schema';
import type { ReadError } from './query';
import { ReadNotice } from './shell/StatePanes';
import { Card, CardHeader, Chip, ChipGroup, EmptyState, SegmentedControl, Skeleton } from './ui';
import { useQueries, useRead, useReads, useRetryFailed, type Read } from './useRead';

/** The name each stream takes on a lane and in a legend. */
export const SERIES_NAMES = {
  velocity: 'connectPage.compare.series.velocity',
  heartrate: 'connectPage.compare.series.heartrate',
  watts: 'connectPage.compare.series.watts',
  cadence: 'connectPage.compare.series.cadence',
  altitude: 'connectPage.compare.series.altitude',
} as const;

/** The colour of a line while another id is lit: a faint tint of its own. */
const dimmed = (colour: string) => `color-mix(in srgb, ${colour} 30%, transparent)`;

/** The track of each id as the phone draws it: one `geo.track` read per id. */
function useTracks(ids: readonly string[]): Record<string, readonly LatLng[]> {
  const queries = useQueries();
  const key = ids.join('\n');
  const [held, setHeld] = useState<Record<string, readonly LatLng[]>>({});
  useEffect(() => {
    let current = true;
    for (const id of key ? key.split('\n') : []) {
      geoText(queries, 'geo.track', id).then(
        (text) => {
          const points = trackPositions(text).map(([lng, lat]): LatLng => [lat, lng]);
          if (current) setHeld((before) => ({ ...before, [id]: points }));
        },
        () => undefined
      );
    }
    return () => {
      current = false;
    };
  }, [queries, key]);
  return held;
}

/** What a compared set is drawn from: its tracks, streams, records and summaries, each read per id. */
export type CompareReads = {
  tracks: Record<string, readonly LatLng[]>;
  cards: ReturnType<typeof cardOfRecord>[];
  details: Record<string, Detail | undefined>;
  /** The first read that failed, or null. */
  error: ReadError | null;
  /** Asks again each read that failed. */
  retry: () => void;
};

/** The reads a compared set is drawn from, asked for `wanted` in their order. */
export function useCompareReads(wanted: readonly string[]): CompareReads {
  const tracks = useTracks(wanted);
  const recordAsks = wanted.map((id) => ({ method: 'activity.record', args: { id } }));
  const recordReads = useReads(recordAsks);
  const retryRecords = useRetryFailed(recordAsks, recordReads);
  const summaryReads = useReads(wanted.map((id) => ({ method: 'activity.summary', args: { id } })));

  const cards = wanted.flatMap((_id, at) => {
    const record = (recordReads[at]?.data as Methods['activity.record']['result'] | undefined)
      ?.record;
    return record ? [cardOfRecord(record as unknown as RecordFacts)] : [];
  });
  const details: Record<string, Detail | undefined> = {};
  wanted.forEach((id, at) => {
    const summary = summaryReads[at]?.data as Omit<Detail, 'id'> | undefined;
    if (summary) details[id] = { id, ...summary };
  });
  const failed = recordReads.find((read) => read?.error);
  return { tracks, cards, details, error: failed?.error ?? null, retry: retryRecords };
}

/** What the lanes are drawn from: the one `compare.series` read, and the element whose width sizes its grid. */
export type CompareLaneReads = {
  frame: RefObject<HTMLDivElement | null>;
  read: Read<Methods['compare.series']['result']>;
  placed: CompareLanes | null;
};

/** The one `compare.series` ask for a set and a view, sized to the chart's width. */
export function useCompareLanes(set: readonly Compared[], view: CompareView): CompareLaneReads {
  const frame = useRef<HTMLDivElement>(null);
  const width = useWidth(frame);
  const ids = set.map((entry) => entry.id);
  const ask =
    view.tab === 'series' && ids.length >= 2
      ? compareSeriesAsk(ids, view, gridPoints(width))
      : null;
  const read = useRead('compare.series', ask);
  const key = `${ids.join(',')}|${view.series.join(',')}`;
  const placed = useMemo(
    () => (read.data ? compareLanes(read.data, set, view.series) : null),
    // The set and the streams are compared by value through `key`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [read.data, key]
  );
  return { frame, read, placed };
}

/** The one-line legend note for an activity that has no sample of a lane drawn, or null. */
export function missingNote(
  t: TFunction,
  streams: readonly CompareType[] | undefined
): string | null {
  return streams?.length
    ? t('connectPage.compare.noSamples', {
        series: streams.map((name) => t(SERIES_NAMES[name])).join(', '),
      })
    : null;
}

/**
 * The compared lines as lanes on one shared grid, one per chosen stream, and the table of
 * figures. The view is the one the parent holds in the address, else kept here; `passes` adds
 * elapsed time to the table. `lit` names the id the pointer is over elsewhere.
 */
export function CompareFigures(props: {
  set: readonly Compared[];
  reads: CompareReads;
  lanes: CompareLaneReads;
  passes?: Record<string, Pass>;
  view: CompareView;
  onView: (view: CompareView) => void;
  lit?: string | null;
  onLit?: (id: string | null) => void;
}) {
  const { set, reads, view } = props;
  const { t } = useTranslation();
  const [ownLit, setOwnLit] = useState<string | null>(null);
  const lit = props.onLit ? (props.lit ?? null) : ownLit;
  const setLit = props.onLit ?? setOwnLit;
  const nameOf = (id: string) => reads.cards.find((card) => card.id === id)?.name ?? id;
  const { placed, read, frame } = props.lanes;
  const ids = set.map((entry) => entry.id);
  const writeX = (value: number) =>
    view.axis === 'time' ? attemptTime(value) : distanceValue(value);
  const toggle = (name: CompareType) => {
    const on = view.series.includes(name);
    if (on && view.series.length === 1) return;
    props.onView({
      ...view,
      series: COMPARE_SERIES.filter((key) => (key === name ? !on : view.series.includes(key))),
    });
  };
  const lanes: LaneSeries[] = (placed?.lanes ?? []).map((lane) => {
    const spec = lanesFor(undefined).find((candidate) => candidate.key === lane.series);
    const scale = spec?.scale ?? 1;
    return {
      key: lane.series,
      name: t(SERIES_NAMES[lane.series]),
      unit: spec?.unit ?? '',
      colour: streamColour(spec?.stream ?? 'speed'),
      values: [],
      overlays: lane.activities.map((entry) => {
        const colour = compareLineColour(entry.colour);
        return {
          key: entry.id,
          name: nameOf(entry.id),
          colour: lit === null || lit === entry.id ? colour : dimmed(colour),
          values: scale === 1 ? entry.values : entry.values.map((value) => value * scale),
        };
      }),
      ...(spec?.zero ? { zero: true } : {}),
    };
  });
  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    const step = event.key === ']' ? 1 : event.key === '[' ? -1 : 0;
    if (step === 0 || event.ctrlKey || event.metaKey || event.altKey) return;
    event.preventDefault();
    setLit(steppedLit(ids, lit, step));
  };

  return (
    <>
      <Card label={t('connectPage.compare.chart')}>
        <CardHeader
          title={t('connectPage.compare.chart')}
          actions={
            <SegmentedControl<CompareTab>
              hideLabel
              label={t('connectPage.compare.tab.label')}
              value={view.tab}
              options={[
                { value: 'series', label: t('connectPage.compare.tab.series') },
                { value: 'curves', label: t('connectPage.compare.tab.curves') },
              ]}
              onChange={(next) => props.onView({ ...view, tab: next })}
            />
          }
        />
        {view.tab === 'curves' ? (
          <CompareCurves
            set={set}
            view={view}
            onView={props.onView}
            nameOf={nameOf}
            lit={lit}
            onLit={setLit}
          />
        ) : (
          <>
            <div className="compare-chart-controls">
              <SegmentedControl<CompareAxis>
                hideLabel
                label={t('connectPage.compare.axis')}
                value={view.axis}
                options={[
                  { value: 'distance', label: t('connectPage.compare.byDistance') },
                  { value: 'time', label: t('connectPage.compare.byTime') },
                ]}
                onChange={(next) => props.onView({ ...view, axis: next })}
              />
              <ChipGroup label={t('connectPage.compare.series.label')}>
                {COMPARE_SERIES.map((name) => (
                  <Chip
                    key={name}
                    compact
                    selected={view.series.includes(name)}
                    onToggle={() => toggle(name)}
                  >
                    {t(SERIES_NAMES[name])}
                  </Chip>
                ))}
              </ChipGroup>
            </div>
            <div id="compare-chart" ref={frame} data-axis={view.axis} onKeyDown={onKeyDown}>
              {read.error ? (
                <ReadNotice
                  error={read.error}
                  subject={t('connectPage.compare.chart')}
                  onRetry={read.retry}
                />
              ) : placed === null ? (
                <Skeleton shape="chart" lines={4} label={t('connectPage.read.loading')} />
              ) : lanes.length > 0 ? (
                <Lanes
                  xs={placed.xs}
                  xKind={view.axis === 'time' ? 'duration' : 'number'}
                  xFormat={writeX}
                  xTitle={view.axis === 'time' ? t('connectPage.compare.byTime') : distanceUnit()}
                  lanes={lanes}
                  label={t('connectPage.compare.chart')}
                  none="–"
                />
              ) : (
                <EmptyState title={t('connectPage.compare.noSeries')} />
              )}
            </div>
          </>
        )}
      </Card>
      <Card label={t('connectPage.compare.figures')}>
        {reads.cards.length >= 2 ? (
          <CompareTable
            cards={reads.cards}
            details={reads.details}
            passes={props.passes ?? {}}
            dropped={[]}
            heading={false}
          />
        ) : (
          <Skeleton shape="rows" lines={4} label={t('connectPage.read.loading')} />
        )}
      </Card>
    </>
  );
}
