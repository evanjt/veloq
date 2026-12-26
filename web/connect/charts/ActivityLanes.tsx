// The activity's streams as lanes on one shared x axis and crosshair, with the
// lane list a set of streams carries. The activity page and the recording page
// draw their streams through it.

import type { ParseKeys } from 'i18next';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { crosshair, seriesRange, type ChartData } from '../chart';
import {
  distanceUnit,
  cadenceUnitLabel,
  distanceValue,
  attemptTime,
  km,
  paceText,
  speedUnit,
  speedValue,
  unitSystemNow,
} from '../format';
import { sportMark } from '../preview';
import { stoppedSpeedMs } from '@/features/recording/lib/sportCategoryDetector';
import type { ActivityType } from '@/types';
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
type LaneSpec = {
  key: string;
  label: ParseKeys;
  unit: string;
  stream: ChartStream;
  /** Writes a metric value in the lane's unit, where that is not the metric one. */
  convert?: (value: number) => number;
  fill?: boolean;
  zero?: boolean;
  /** Writes a value as the lane's readout and range chip do, where the plain figure would not read. */
  format?: (value: number) => string;
};

const FEET_PER_METRE = 3.280839895;
const KM_PER_MILE = 1.609344;
const YARDS_PER_METRE_HUNDRED = 0.9144;

/** The lanes in the order they stack, in the unit system the page writes distances in. */
function laneSpecs(swim = false): LaneSpec[] {
  const imperial = unitSystemNow() === 'imperial';
  const perMile = (minutesPerKm: number) => minutesPerKm * KM_PER_MILE;
  return [
    {
      key: 'altitude',
      label: 'connectPage.chart.elevation',
      unit: imperial ? 'ft' : 'm',
      ...(imperial ? { convert: (metres: number) => metres * FEET_PER_METRE } : {}),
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
      unit: speedUnit(),
      stream: 'speed',
      convert: speedValue,
      zero: true,
    },
    {
      key: 'pace',
      label: 'connectPage.chart.pace',
      // A swim's pace is over 100 m or 100 yd, so its series is minutes per 100 m.
      unit: swim ? (imperial ? 'min/100 yd' : 'min/100 m') : imperial ? 'min/mi' : 'min/km',
      stream: 'pace',
      ...(imperial
        ? { convert: swim ? (minutes: number) => minutes * YARDS_PER_METRE_HUNDRED : perMile }
        : {}),
      format: paceText,
    },
    {
      key: 'gap',
      label: 'connectPage.chart.gap',
      unit: imperial ? 'min/mi' : 'min/km',
      stream: 'gap',
      ...(imperial ? { convert: perMile } : {}),
      format: paceText,
    },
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
      convert: (joules: number) => joules / 1000,
      zero: true,
    },
    {
      key: 'temp',
      label: 'connectPage.chart.temperature',
      unit: imperial ? '°F' : '°C',
      stream: 'temp',
      ...(imperial ? { convert: (celsius: number) => (celsius * 9) / 5 + 32 } : {}),
    },
  ];
}

/** The lanes with cadence in the unit the sport records it in: rpm for revolutions, spm for steps and strokes. */
export function lanesFor(cadenceUnit: FfiCadenceUnit | undefined, swim = false) {
  const unit = cadenceUnitLabel(cadenceUnit);
  return laneSpecs(swim).map((lane) => (lane.key === 'cadence' ? { ...lane, unit } : lane));
}

/**
 * The activity's streams with a pace series, minutes per kilometre from the
 * speed stream, for a run or a walk (minutes per 100 m for a swim); a sample under the sport's stop speed has no pace, nor has a grade adjusted one. Any other
 * sport's streams come back as they are.
 */
export function withPace(
  data: ChartData | null,
  sportType: string | null | undefined
): ChartData | null {
  const family = sportMark(sportType).family;
  const speed = data?.series['velocity'];
  if (!data || !speed || (family !== 'run' && family !== 'walk' && family !== 'swim')) return data;
  // A swim's pace is over 100 m, every other over a kilometre.
  const unitMetres = family === 'swim' ? 100 : 1000;
  const floor = stoppedSpeedMs((sportType ?? '') as ActivityType);
  const gap = data.series['gap'];
  // A grade adjusted pace is minutes a kilometre, so the slowest it can be and still move is the floor's.
  const slowest = 1000 / floor / 60;
  return {
    ...data,
    series: {
      ...data.series,
      pace: speed.map((metres) => (metres >= floor ? unitMetres / metres / 60 : NaN)),
      ...(gap ? { gap: gap.map((minutes) => (minutes > slowest ? NaN : minutes)) } : {}),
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
  const swim = sportMark(sportType).family === 'swim';
  return paced ? lanesFor(cadenceUnit, swim).filter((lane) => seriesRange(paced, lane.key)) : [];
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
  /** The activity's sport, which says whether the pace lane is over a kilometre or 100 m. */
  sportType?: string | null | undefined;
  series: { loading: boolean; error: ReadError | null; retry: () => void } | undefined;
  position: Position | null;
  onPosition: (position: Position | null) => void;
  onRange?: (range: IndexRange | null) => void;
  /** A range set from outside the chart, such as a chosen interval. */
  focus: IndexRange | null;
  /** Spans lit without zooming, one for each chosen lap or run of laps that is not joined. */
  bands?: readonly IndexRange[];
}) {
  const { data } = props;
  const { t } = useTranslation();
  const [axis, setAxis] = useState<XAxisChoice>('distance');
  const recorded = useMemo(
    () => recordedLanes(data, props.sportType, props.cadenceUnit),
    [data, props.sportType, props.cadenceUnit]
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
              const { convert } = lane;
              return {
                key: lane.key,
                name: t(lane.label),
                unit: lane.unit,
                colour: streamColour(lane.stream),
                values: convert
                  ? (data.series[lane.key] ?? []).map(convert)
                  : (data.series[lane.key] ?? []),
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
  // A pointer over the map knows the sample and not its figures, so the reading takes them from
  // the lanes' own streams at that sample.
  const at = props.position?.index ?? null;
  const reading =
    props.position && at !== null
      ? `${km(data.distance[at] ?? props.position.distance)} · ${attemptTime(
          data.time[at] ?? props.position.time
        )}`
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
      {data.noElevation ? <p className="note">{t('activityDetail.noElevation')}</p> : null}
      {data.elevationOwed ? <p className="note">{t('activityDetail.elevationOwed')}</p> : null}
      <div id="activity-lanes">
        {lanes.length === 0 ? (
          <EmptyState title={t('connectPage.activity.noStreamsShown')} />
        ) : (
          <Lanes
            key={shown}
            xs={shown === 'distance' ? data.distance : data.time}
            xKind={shown === 'distance' ? 'number' : 'duration'}
            xFormat={(value) => (shown === 'distance' ? distanceValue(value) : attemptTime(value))}
            xHeading={(value) =>
              shown === 'distance'
                ? `${distanceValue(value)} ${distanceUnit()}`
                : attemptTime(value)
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
            {...(props.bands ? { bands: props.bands } : {})}
            {...(props.onRange ? { onRange: props.onRange } : {})}
            label={t('connectPage.activity.charts')}
            none="–"
          />
        )}
      </div>
    </Card>
  );
}
