// The reads a compared set is drawn from, and the figures drawn from them: one
// series on shared axes and the table of figures. The compare page and the
// activity page's comparison in place both read and draw through this file.

import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { chartDataOf, DETAIL_STREAM_TYPES } from './activity';
import type { ChartData } from './chart';
import { CompareTable } from './CompareTable';
import {
  cardOfRecord,
  compareLinePaths,
  compareSeries,
  COMPARE_SERIES,
  firstSeries,
  type Compared,
  type Pass,
  type RecordFacts,
} from './compare';
import type { Detail } from './feedReads';
import type { LatLng } from './fit';
import { geoText, trackPositions } from './map/activityLayers';
import type { Methods } from './schema';
import type { ReadError } from './query';
import { Card, CardHeader, EmptyState, SegmentedControl, Skeleton } from './ui';
import { useQueries, useReads } from './useRead';

const CHART = { width: 1000, height: 260 };

type Axis = 'distance' | 'time';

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
  /** True while the streams are on their way for the first time. */
  loading: boolean;
};

/** The reads a compared set is drawn from, asked for `wanted` in their order. */
export function useCompareReads(wanted: readonly string[]): CompareReads {
  const tracks = useTracks(wanted);
  const streamReads = useReads(
    wanted.map((id) => ({ method: 'activity.streams', args: { id, types: DETAIL_STREAM_TYPES } }))
  );
  const recordReads = useReads(wanted.map((id) => ({ method: 'activity.record', args: { id } })));
  const summaryReads = useReads(wanted.map((id) => ({ method: 'activity.summary', args: { id } })));

  const streams = useMemo(() => {
    const held: Record<string, ChartData | null> = {};
    wanted.forEach((id, at) => {
      const answer = streamReads[at]?.data as Methods['activity.streams']['result'] | undefined;
      held[id] = chartDataOf(answer);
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
  return { tracks, streams, cards, details, error: failed?.error ?? null, loading };
}

/**
 * The compared lines as one series on shared axes, and the table of figures.
 * The series and the axis are chosen here; `passes` adds elapsed time to the table.
 */
export function CompareFigures(props: {
  set: readonly Compared[];
  reads: CompareReads;
  passes?: Record<string, Pass>;
}) {
  const { set, reads } = props;
  const { t } = useTranslation();
  const [axis, setAxis] = useState<Axis>('distance');
  const [chosen, setChosen] = useState<string | null>(null);
  const available = COMPARE_SERIES.filter((key) =>
    Object.values(reads.streams).some((data) => data?.series[key])
  );
  const key =
    chosen && available.some((name) => name === chosen) ? chosen : firstSeries(reads.streams);
  const lines = key ? compareSeries(set, reads.streams, key) : [];
  const paths = key ? compareLinePaths(lines, axis, key, CHART.width, CHART.height) : [];

  return (
    <>
      <Card label={t('connectPage.compare.chart')}>
        <CardHeader
          title={t('connectPage.compare.chart')}
          actions={
            <>
              <SegmentedControl<Axis>
                label={t('connectPage.compare.axis')}
                value={axis}
                options={[
                  { value: 'distance', label: t('connectPage.compare.byDistance') },
                  { value: 'time', label: t('connectPage.compare.byTime') },
                ]}
                onChange={setAxis}
              />
              {available.length > 1 ? (
                <SegmentedControl<string>
                  label={t('connectPage.compare.series.label')}
                  value={key ?? ''}
                  options={available.map((name) => ({
                    value: name,
                    label: t(SERIES_NAMES[name]),
                  }))}
                  onChange={setChosen}
                />
              ) : null}
            </>
          }
        />
        {reads.loading ? (
          <Skeleton lines={4} label={t('connectPage.read.loading')} />
        ) : paths.length ? (
          <svg
            id="compare-chart"
            viewBox={`0 0 ${CHART.width} ${CHART.height}`}
            role="img"
            aria-label={t('connectPage.compare.chart')}
          >
            {paths.map((path) => (
              <path
                key={path.id}
                id={`compare-line-${path.id}`}
                className={`compare-line ${path.colour}`}
                data-compared={path.id}
                d={path.d}
                fill="none"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            ))}
          </svg>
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
          <Skeleton lines={4} label={t('connectPage.read.loading')} />
        )}
      </Card>
    </>
  );
}
