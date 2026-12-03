// The activity's streams as lanes on one shared x axis and crosshair, with the
// lane list a set of streams carries. The activity page and the recording page
// draw their streams through it.

import type { ParseKeys } from 'i18next';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { crosshair, seriesRange, type ChartData } from '../chart';
import { clock, distanceUnit, distanceValue, elapsed, km, paceText } from '../format';
import { rangeReadout } from '../activity';
import { sportMark } from '../preview';
import type { FfiCadenceUnit } from '../schema';
import type { ReadError } from '../query';
import { ReadNotice } from '../shell/StatePanes';
import type { ChartStream } from '../theme';
import { Card, CardHeader, Chip, ChipGroup, EmptyState, SegmentedControl, Skeleton } from '../ui';
import { Lanes, type LaneSeries } from './Lanes';
import { streamColour } from './colours';
import type { IndexRange } from './scale';

/** Where the pointer rests on the chart, shared with the map slot. */
export type Position = { index: number; time: number; distance: number };

/** The lanes in the order they stack, each with its stream colour and how its values are drawn. */
const LANES: {
  key: string;
  label: ParseKeys;
  unit: string;
  stream: ChartStream;
  scale?: number;
  fill?: boolean;
  zero?: boolean;
  /** Writes a value as the lane's readout and range chip do, where the plain figure would not read. */
  format?: (value: number) => string;
}[] = [
  {
    key: 'altitude',
    label: 'connectPage.chart.elevation',
    unit: 'm',
    stream: 'elevation',
    fill: true,
  },
  {
    key: 'heartrate',
    label: 'connectPage.chart.heartRate',
    unit: 'bpm',
    stream: 'heartrate',
  },
  {
    key: 'watts',
    label: 'connectPage.chart.power',
    unit: 'W',
    stream: 'power',
    zero: true,
  },
  {
    key: 'velocity',
    label: 'connectPage.chart.speed',
    unit: 'km/h',
    stream: 'speed',
    scale: 3.6,
    zero: true,
  },
  {
    key: 'pace',
    label: 'connectPage.chart.pace',
    unit: 'min/km',
    stream: 'pace',
    format: paceText,
  },
  { key: 'gap', label: 'connectPage.chart.gap', unit: 'min/km', stream: 'gap' },
  {
    key: 'cadence',
    label: 'connectPage.chart.cadence',
    unit: 'rpm',
    stream: 'cadence',
    zero: true,
  },
  {
    key: 'grade',
    label: 'connectPage.chart.grade',
    unit: '%',
    stream: 'grade',
  },
  {
    key: 'wbal',
    label: 'connectPage.chart.wbal',
    unit: 'kJ',
    stream: 'wbal',
    scale: 0.001,
    zero: true,
  },
  {
    key: 'temp',
    label: 'connectPage.chart.temperature',
    unit: '°C',
    stream: 'temp',
  },
];

/** The lanes with cadence in the unit the sport records it in: rpm for revolutions, spm for steps and strokes. */
export function lanesFor(cadenceUnit: FfiCadenceUnit | undefined) {
  const unit = cadenceUnit === undefined || cadenceUnit === 'rpm' ? 'rpm' : 'spm';
  return LANES.map((lane) => (lane.key === 'cadence' ? { ...lane, unit } : lane));
}

/**
 * The activity's streams with a pace series, minutes per kilometre from the
 * speed stream, for a run or a walk; a stopped sample has no pace. Any other
 * sport's streams come back as they are.
 */
export function withPace(
  data: ChartData | null,
  sportType: string | null | undefined
): ChartData | null {
  const family = sportMark(sportType).family;
  const speed = data?.series['velocity'];
  if (!data || !speed || (family !== 'run' && family !== 'walk')) return data;
  return {
    ...data,
    series: {
      ...data.series,
      pace: speed.map((metres) => (metres > 0 ? 1000 / metres / 60 : NaN)),
    },
  };
}

/** The lanes a set of streams draws for a sport: those it carries values for, with a pace lane for a run or a walk. */
export function recordedLanes(
  data: ChartData | null,
  sportType: string | null | undefined,
  cadenceUnit: FfiCadenceUnit | undefined
) {
  const paced = withPace(data, sportType);
  return paced ? lanesFor(cadenceUnit).filter((lane) => seriesRange(paced, lane.key)) : [];
}

/** The order lanes earn a place in the first four: elevation, power, heart rate, then pace or speed, pace first for a run. */
const FIRST_VIEW = ['altitude', 'watts', 'heartrate', 'pace', 'velocity', 'gap', 'cadence'];

/** How many lanes open switched on; the rest wait on their chips. */
const FIRST_VIEW_LANES = 4;

/**
 * The lanes a first view leaves off: all but the first four the activity has,
 * in the order the spec ranks them, so a missing lane makes room for the next.
 */
export function defaultOffLanes(present: readonly string[]): ReadonlySet<string> {
  const rank = (key: string) => {
    const at = FIRST_VIEW.indexOf(key);
    return at === -1 ? FIRST_VIEW.length : at;
  };
  const ranked = [...present].sort((a, b) => rank(a) - rank(b));
  return new Set(ranked.slice(FIRST_VIEW_LANES));
}

type XAxisChoice = 'distance' | 'time';

export function ActivityLanes(props: {
  data: ChartData | null;
  cadenceUnit?: FfiCadenceUnit | undefined;
  series: { loading: boolean; error: ReadError | null; retry: () => void } | undefined;
  position: Position | null;
  onPosition: (position: Position | null) => void;
  onRange?: (range: IndexRange | null) => void;
  range: IndexRange | null;
  /** A range set from outside the chart, such as a chosen interval. */
  focus: IndexRange | null;
}) {
  const { data } = props;
  const { t } = useTranslation();
  const lanesOf = useMemo(() => lanesFor(props.cadenceUnit), [props.cadenceUnit]);
  const [axis, setAxis] = useState<XAxisChoice>('distance');
  const recorded = useMemo(
    () => recordedLanes(data, undefined, props.cadenceUnit),
    [data, props.cadenceUnit]
  );
  const [chosen, setOff] = useState<ReadonlySet<string> | null>(null);
  const off = useMemo(
    () => chosen ?? defaultOffLanes(recorded.map((lane) => lane.key)),
    [chosen, recorded]
  );
  const lanes = useMemo<LaneSeries[]>(
    () =>
      data
        ? recorded
            .filter((lane) => !off.has(lane.key))
            .map((lane) => {
              const scale = lane.scale ?? 1;
              return {
                key: lane.key,
                name: t(lane.label),
                unit: lane.unit,
                colour: streamColour(lane.stream),
                values:
                  scale === 1
                    ? (data.series[lane.key] ?? [])
                    : (data.series[lane.key] ?? []).map((v) => v * scale),
                ...(lane.fill ? { fill: true } : {}),
                ...(lane.zero ? { zero: true } : {}),
                ...(lane.format ? { format: lane.format } : {}),
              };
            })
        : [],
    [data, recorded, off, t]
  );
  if (!data || data.time.length === 0 || recorded.length === 0) {
    return (
      <Card label={t('connectPage.activity.charts')}>
        <CardHeader title={t('connectPage.activity.charts')} />
        {props.series?.error ? (
          <ReadNotice
            error={props.series.error}
            subject={t('connectPage.activity.charts')}
            onRetry={props.series.retry}
          />
        ) : props.series?.loading ? (
          <Skeleton shape="chart" label={t('connectPage.read.loading')} />
        ) : (
          <EmptyState title={t('connectPage.activity.noSeries')} />
        )}
      </Card>
    );
  }
  const hasDistance = (data.distance[data.distance.length - 1] ?? 0) > 0;
  const shown: XAxisChoice = hasDistance ? axis : 'time';
  const onAt = (next: number | null) => {
    const sample = next === null ? null : crosshair(data, [], next);
    props.onPosition(
      sample ? { index: sample.index, time: sample.time, distance: sample.distance } : null
    );
  };
  const reading = props.position
    ? `${km(props.position.distance)} · ${clock(props.position.time)}`
    : null;
  const toggle = (key: string) => {
    const next = new Set(off);
    if (!next.delete(key)) next.add(key);
    setOff(next);
  };
  return (
    <Card label={t('connectPage.activity.charts')}>
      <CardHeader
        title={t('connectPage.activity.charts')}
        actions={
          <>
            <span id="crosshair-reading">{reading}</span>
            {hasDistance ? (
              <SegmentedControl
                hideLabel
                id="activity-axis"
                label={t('connectPage.chart.axis')}
                value={shown}
                options={[
                  { value: 'distance', label: t('connectPage.facts.distance') },
                  { value: 'time', label: t('connectPage.chart.time') },
                ]}
                onChange={(next) => {
                  // The lanes start afresh on the other axis, so the brush on this one is gone.
                  props.onRange?.(null);
                  setAxis(next);
                }}
              />
            ) : null}
          </>
        }
      />
      <ChipGroup label={t('connectPage.activity.streams')}>
        {recorded.map((lane) => (
          <Chip key={lane.key} selected={!off.has(lane.key)} onToggle={() => toggle(lane.key)}>
            <span
              className="swatch"
              style={{ background: streamColour(lane.stream) }}
              aria-hidden="true"
            />
            {t(lane.label)}
          </Chip>
        ))}
      </ChipGroup>
      <RangeReadoutBar data={data} range={props.range} lanes={lanesOf} />
      <div id="activity-lanes">
        {lanes.length === 0 ? (
          <EmptyState title={t('connectPage.activity.noStreamsShown')} />
        ) : (
          <Lanes
            key={shown}
            xs={shown === 'distance' ? data.distance : data.time}
            xKind={shown === 'distance' ? 'number' : 'duration'}
            xFormat={(value) =>
              shown === 'distance' ? distanceValue(value) : elapsed(value * 1000)
            }
            xHeading={(value) =>
              shown === 'distance'
                ? `${distanceValue(value)} ${distanceUnit()}`
                : elapsed(value * 1000)
            }
            xTitle={
              shown === 'distance'
                ? `${t('connectPage.facts.distance')} (${distanceUnit()})`
                : `${t('connectPage.chart.time')} (h:mm:ss)`
            }
            lanes={lanes}
            at={props.position?.index ?? null}
            onAt={onAt}
            focus={props.focus}
            {...(props.onRange ? { onRange: props.onRange } : {})}
            label={t('connectPage.activity.charts')}
            none="–"
          />
        )}
      </div>
    </Card>
  );
}

/** A mean as a figure: whole above 100, one decimal below. */
const figure = (value: number) =>
  Math.abs(value) >= 100 ? String(Math.round(value)) : String(Math.round(value * 10) / 10);

/** What the brushed range covers and the mean of each stream over it; absent while no range is set. */
function RangeReadoutBar({
  data,
  range,
  lanes,
}: {
  data: ChartData;
  range: IndexRange | null;
  lanes: ReturnType<typeof lanesFor>;
}) {
  const { t } = useTranslation();
  const readout = rangeReadout(data, range);
  if (!readout) return null;
  return (
    <p id="range-readout" role="status">
      <span>{t('connectPage.activity.range')}</span>
      <span>{km(readout.metres)}</span>
      <span>{elapsed(readout.seconds * 1000)}</span>
      {lanes
        .filter((lane) => readout.averages[lane.key] !== undefined)
        .map((lane) => (
          <span key={lane.key}>
            {t(lane.label)}{' '}
            {(lane.format ?? figure)((readout.averages[lane.key] ?? 0) * (lane.scale ?? 1))}{' '}
            {lane.unit}
          </span>
        ))}
    </p>
  );
}
