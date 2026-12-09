// The reads a compared set is drawn from, and the figures drawn from them: one
// series on shared axes and the table of figures. The compare page and the
// activity page's comparison in place both read and draw through this file.

import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { chartDataOf, streamsAsk } from './activity';
import type { ChartData } from './chart';
import { CompareTable } from './CompareTable';
import { Chart } from './charts/Chart';
import { compareLineColour } from './charts/colours';
import {
  cardOfRecord,
  compareGrid,
  compareSeries,
  COMPARE_SERIES,
  readCompareView,
  type CompareAxis,
  type CompareView,
  type Compared,
  type Pass,
  type RecordFacts,
} from './compare';
import type { Detail } from './feedReads';
import { PACKED_STREAMS_FROM } from './link';
import { clock, distanceUnit, distanceValue } from './format';
import type { LatLng } from './fit';
import { geoText, trackPositions } from './map/activityLayers';
import type { Methods } from './schema';
import type { ReadError } from './query';
import { Card, CardHeader, EmptyState, SegmentedControl, Skeleton } from './ui';
import { useQueries, useReads, useRetryFailed } from './useRead';

/** The unit each series is written in on the axis, and the factor from the stream's own unit. */
const SERIES_UNITS: Record<string, { unit: string; scale: number }> = {
  velocity: { unit: 'km/h', scale: 3.6 },
  heartrate: { unit: 'bpm', scale: 1 },
  watts: { unit: 'W', scale: 1 },
  cadence: { unit: 'rpm', scale: 1 },
  altitude: { unit: 'm', scale: 1 },
};

/** The colour of a line while another id is lit: a faint tint of its own. */
const dimmed = (colour: string) => `color-mix(in srgb, ${colour} 30%, transparent)`;

const SERIES_NAMES = {
  velocity: 'connectPage.compare.series.velocity',
  heartrate: 'connectPage.compare.series.heartrate',
  watts: 'connectPage.compare.series.watts',
  cadence: 'connectPage.compare.series.cadence',
  altitude: 'connectPage.compare.series.altitude',
} as const;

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
  streams: Record<string, ChartData | null>;
  cards: ReturnType<typeof cardOfRecord>[];
  details: Record<string, Detail | undefined>;
  /** The first read that failed, or null. */
  error: ReadError | null;
  /** Asks again each read that failed. */
  retry: () => void;
  /** True while the streams are on their way for the first time. */
  loading: boolean;
};

/** The reads a compared set is drawn from, asked for `wanted` in their order. */
export function useCompareReads(wanted: readonly string[]): CompareReads {
  const tracks = useTracks(wanted);
  const queries = useQueries();
  const packed = queries.speaks(PACKED_STREAMS_FROM);
  const streamAsks = wanted.map((id) => ({
    method: 'activity.streams',
    args: streamsAsk(queries, id),
  }));
  const recordAsks = wanted.map((id) => ({ method: 'activity.record', args: { id } }));
  const streamReads = useReads(streamAsks);
  const recordReads = useReads(recordAsks);
  const retryStreams = useRetryFailed(streamAsks, streamReads);
  const retryRecords = useRetryFailed(recordAsks, recordReads);
  const summaryReads = useReads(wanted.map((id) => ({ method: 'activity.summary', args: { id } })));

  const streams = useMemo(() => {
    const held: Record<string, ChartData | null> = {};
    wanted.forEach((id, at) => {
      const answer = streamReads[at]?.data as Methods['activity.streams']['result'] | undefined;
      held[id] = chartDataOf(answer, packed);
    });
    return held;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [streamReads]);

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
  const failed = [...streamReads, ...recordReads].find((read) => read?.error);
  const loading = streamReads.some((read) => read?.loading && read.data === undefined);
  const retry = () => {
    retryStreams();
    retryRecords();
  };
  return { tracks, streams, cards, details, error: failed?.error ?? null, retry, loading };
}

/**
 * The compared lines as one series on shared axes, and the table of figures. The series and the
 * axis are the `view` when the parent holds it in the address, else kept here; `passes` adds
 * elapsed time to the table. `lit` names the id the pointer is over elsewhere.
 */
export function CompareFigures(props: {
  set: readonly Compared[];
  reads: CompareReads;
  passes?: Record<string, Pass>;
  view?: CompareView;
  onView?: (view: CompareView) => void;
  lit?: string | null;
  onLit?: (id: string | null) => void;
}) {
  const { set, reads } = props;
  const { t } = useTranslation();
  const [own, setOwn] = useState<{ axis: CompareAxis; series: string | null }>({
    axis: 'distance',
    series: null,
  });
  const available = COMPARE_SERIES.filter((key) =>
    Object.values(reads.streams).some((data) => data?.series[key])
  );
  const view = readCompareView((props.view ?? own).axis, (props.view ?? own).series, available);
  const choose = props.onView ?? setOwn;
  const { axis } = view;
  const key = view.series;
  const lines = key ? compareSeries(set, reads.streams, key) : [];
  const grid = key ? compareGrid(lines, axis, key) : { xs: [], lines: [] };
  const unit = key ? SERIES_UNITS[key] : undefined;
  const scale = unit?.scale ?? 1;
  const lit = props.lit ?? null;
  const nameOf = (id: string) => reads.cards.find((card) => card.id === id)?.name ?? id;
  const writeX = (value: number) => (axis === 'time' ? (clock(value) ?? '') : distanceValue(value));

  return (
    <>
      <Card label={t('connectPage.compare.chart')}>
        <CardHeader
          title={t('connectPage.compare.chart')}
          actions={
            <>
              <SegmentedControl<CompareAxis>
                hideLabel
                label={t('connectPage.compare.axis')}
                value={axis}
                options={[
                  { value: 'distance', label: t('connectPage.compare.byDistance') },
                  { value: 'time', label: t('connectPage.compare.byTime') },
                ]}
                onChange={(next) => choose({ axis: next, series: key })}
              />
              {available.length > 1 ? (
                <SegmentedControl<string>
                  hideLabel
                  label={t('connectPage.compare.series.label')}
                  value={key ?? ''}
                  options={available.map((name) => ({
                    value: name,
                    label: t(SERIES_NAMES[name]),
                  }))}
                  onChange={(next) => choose({ axis, series: next })}
                />
              ) : null}
            </>
          }
        />
        {reads.loading ? (
          <Skeleton shape="chart" lines={4} label={t('connectPage.read.loading')} />
        ) : grid.lines.length ? (
          <div id="compare-chart" data-axis={axis} data-series={key ?? undefined}>
            <Chart
              kind="line"
              categories={grid.xs.map(writeX)}
              x={{ values: grid.xs, kind: 'number', format: writeX }}
              xTitle={axis === 'time' ? t('connectPage.compare.byTime') : distanceUnit()}
              {...(unit ? { yTitle: unit.unit } : {})}
              series={grid.lines.map((line) => {
                const colour = compareLineColour(line.colour);
                return {
                  name: nameOf(line.id),
                  colour: lit === null || lit === line.id ? colour : dimmed(colour),
                  values: line.values.map((value) => (value === null ? null : value * scale)),
                };
              })}
              format={(value) => `${Math.round(value * 10) / 10}${unit ? ` ${unit.unit}` : ''}`}
              label={t('connectPage.compare.chart')}
              empty={t('connectPage.compare.noSeries')}
              none="–"
            />
          </div>
        ) : (
          <EmptyState title={t('connectPage.compare.noSeries')} />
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
