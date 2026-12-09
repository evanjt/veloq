// The fitness page, drawn from the engine's numbers. Charts are SVG in the
// page's colour variables, each with a readout that follows the pointer.

import type { ParseKeys } from 'i18next';
import { Fragment, useEffect, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

import {
  FITNESS_SPORTS,
  fitnessControls,
  fitnessTabFor,
  dotsOnDays,
  OPEN_SEPARATOR,
  openedIds,
  monthLabel,
  weekDays,
  decouplingRows,
  formText,
  formZoneBands,
  loadTrendOnDateAxis,
  monthTickLabels,
  type FormZone,
  dotFamilies,
  monthRows,
  sortMonths,
  wellnessLanes,
  type FitnessChoices,
  type MonthColumn,
} from '../dashboard';
import { Calendar as HeatCalendar } from '../charts/Calendar';
import { Chart, type XValues } from '../charts/Chart';
import {
  fitnessColours,
  formZoneColour,
  streamColour,
  wellnessColour,
  zoneColour,
} from '../charts/colours';
import { Curve } from '../charts/Curve';
import { Lanes } from '../charts/Lanes';
import { DISTANCE_TICKS, DURATION_TICKS } from '../charts/scale';
import { go, type Route } from '../router';
import { tableFileName } from '../ui/tableCsv';
import {
  nextOrder,
  orderRows,
  readTableOrder,
  sortProp,
  writeTableOrder,
  type Ordering,
} from '../tableOrder';
import { useTableLabels } from '../tableLabels';
import {
  Badge,
  Button,
  LinkButton,
  Card,
  CardHeader,
  DataTable,
  EmptyState,
  GridCell,
  PageGrid,
  SegmentedControl,
  StatStrip,
  StatTile,
  type StatDelta,
  Tabs,
  type Column,
} from '../ui';
import { PeriodPicker } from '../ui/PeriodPicker';
import { dayText, dayTextOf, plainNumber } from '../format';
import { widerPeriod } from '../fitness';
import { trailingDays } from '../period';
import type { ReadState } from '../query';
import type { Methods } from '../schema';
import type { Panels } from '../fitnessReads';
import { ReadBoundary, Reading } from '../shell/StatePanes';

type Wellness = Methods['fitness.wellness']['result'];
type Loads = Methods['fitness.loads']['result'];
type Zones = Methods['fitness.zones']['result'];
type PowerCurve = Methods['fitness.powerCurve']['result'];
type PaceCurve = Methods['fitness.paceCurve']['result'];
type Screen = Methods['fitness.screen']['result'];
type BestEfforts = Methods['fitness.bestEfforts']['result'];

type Line = { className: string; values: (number | null)[] };

const LINE_COLOURS: Record<string, string> = {
  'line-a': 'var(--colour-chart-series)',
  'line-b': 'var(--colour-fatigue-atl)',
  'line-c': 'var(--colour-action-primary)',
};

/**
 * A line chart over shared categories with a hover readout. `labels` are the
 * readout's heading for each position, and `format` writes one value.
 */
export function LineChart({
  labels,
  lines,
  names,
  format,
  label,
  colours,
  x,
  xTitle,
  yTitle,
  bands,
  at,
  onAt,
  onPick,
}: {
  labels: string[];
  lines: Line[];
  names: string[];
  format: (value: number) => string;
  label?: string;
  /** One colour per line, in place of the page's line colours. */
  colours?: string[];
  /** Real positions for the labels, so the axis is by time and not by order. */
  x?: XValues;
  xTitle?: string;
  yTitle?: string;
  bands?: { name: string; colour: string; from: number; to: number }[];
  /** The crosshair's day, shared with the charts stacked with this one. */
  at?: number | null;
  onAt?: (index: number | null) => void;
  /** Told the point a click or Enter on the crosshair picks. */
  onPick?: (index: number) => void;
}) {
  const { t } = useTranslation();
  return (
    <Chart
      kind="line"
      {...(onPick ? { onPick } : {})}
      {...(at !== undefined ? { at } : {})}
      {...(onAt ? { onAt } : {})}
      {...(onPick ? { onPick } : {})}
      categories={labels}
      series={lines.map((line, n) => ({
        name: names[n] ?? '',
        colour: colours?.[n] ?? LINE_COLOURS[line.className] ?? 'var(--colour-chart-series)',
        values: line.values,
      }))}
      format={format}
      label={label ?? names.join(', ')}
      empty={t('connectPage.fitness.noData')}
      none={t('connectPage.fitness.none')}
      {...(x ? { x } : {})}
      {...(xTitle ? { xTitle } : {})}
      {...(yTitle ? { yTitle } : {})}
      {...(bands ? { bands } : {})}
    />
  );
}

/** A date axis over `YYYY-MM-DD` days, spaced by the days between them. */
const dateAxis = (days: readonly string[]): XValues => ({
  values: days.map((day) => Date.parse(day)),
  kind: 'time',
});

/** The fill of each form zone, from the form palette. */
const FORM_ZONE_COLOURS: Record<FormZone, string> = {
  highRisk: formZoneColour('highRisk'),
  optimal: formZoneColour('optimal'),
  greyZone: formZoneColour('greyZone'),
  fresh: formZoneColour('fresh'),
  transition: formZoneColour('transition'),
};

const COVERAGE_NOTES: Record<Wellness['coverage'], [ParseKeys, ParseKeys] | null> = {
  loaded: null,
  empty: ['connectPage.fitness.noWellness', 'connectPage.fitness.noWellnessDetail'],
  notFetched: [
    'connectPage.fitness.wellnessNotFetched',
    'connectPage.fitness.wellnessNotFetchedDetail',
  ],
};

type Crosshair = { at: number | null; onAt: (index: number | null) => void };
type PickDay = { onPickDay?: (date: string) => void };
/** The next longer range and the choosing of it, unset when the longest is already chosen. */
type Wider = { days: number; pick: () => void };
type Widen = { wider?: Wider | undefined };

/** An empty state that names its cause and, when a longer range exists, offers it. */
function RangeEmpty({ title, detail, wider }: { title: string; detail: string } & Widen) {
  const { t } = useTranslation();
  return (
    <EmptyState
      title={title}
      detail={detail}
      {...(wider
        ? {
            action: (
              <Button variant="secondary" onClick={wider.pick}>
                {t('connectPage.fitness.widenRange', { count: wider.days })}
              </Button>
            ),
          }
        : {})}
    />
  );
}

export function WellnessPanel({
  data,
  at,
  onAt,
  onPickDay,
  wider,
}: { data: Wellness } & Crosshair & PickDay & Widen) {
  const { t } = useTranslation();
  const bands = formZoneBands(data.formZoneEdges, -1000, 1000).map((band) => ({
    name: t(`formZones.${band.zone}`),
    colour: FORM_ZONE_COLOURS[band.zone],
    from: band.from,
    to: band.to,
  }));
  const note = COVERAGE_NOTES[data.coverage];
  return (
    <>
      <LineChart
        at={at}
        onAt={onAt}
        {...(onPickDay
          ? {
              onPick: (i: number) => {
                const date = data.days[i]?.date;
                if (date) onPickDay(date);
              },
            }
          : {})}
        labels={data.days.map((day) => day.date)}
        lines={[
          { className: 'line-a', values: data.days.map((day) => day.ctl) },
          { className: 'line-b', values: data.days.map((day) => day.atl) },
          { className: 'line-c', values: data.form },
        ]}
        names={[
          t('connectPage.facts.fitness'),
          t('connectPage.fitness.fatigue'),
          `${t('connectPage.facts.form')}${data.formAsPercent ? ' (%)' : ''}`,
        ]}
        format={plainNumber}
        colours={[fitnessColours.fitness, fitnessColours.fatigue, 'var(--primary)']}
        bands={bands}
        x={dateAxis(data.days.map((day) => day.date))}
        xTitle={t('connectPage.fitness.axisDate')}
        yTitle={t('connectPage.fitness.loadUnit')}
      />
      {note ? <RangeEmpty title={t(note[0])} detail={t(note[1])} wider={wider} /> : null}
    </>
  );
}

/** HRV, resting heart rate, sleep and weight as lanes over the same days as the fitness chart. */
function WellnessLanes({ data, at, onAt, wider }: { data: Wellness } & Crosshair & Widen) {
  const { t } = useTranslation();
  const lanes = wellnessLanes(data.days);
  if (lanes.length === 0) {
    return (
      <RangeEmpty
        title={t('connectPage.fitness.noWellness')}
        detail={t('connectPage.fitness.noWellnessDetail')}
        wider={wider}
      />
    );
  }
  const dates = data.days.map((day) => day.date);
  const meta = {
    hrv: { name: t('connectPage.fitness.hrv'), unit: 'ms', colour: wellnessColour('hrv') },
    restingHr: {
      name: t('connectPage.fitness.restingHr'),
      unit: 'bpm',
      colour: wellnessColour('restingHr'),
    },
    sleep: {
      name: t('connectPage.fitness.sleep'),
      unit: 'h',
      colour: 'var(--colour-action-primary)',
    },
    weight: {
      name: t('connectPage.fitness.weight'),
      unit: 'kg',
      colour: 'var(--colour-chart-series)',
    },
  } as const;
  return (
    <Lanes
      xs={dates.map((date) => Date.parse(date))}
      xKind="time"
      xFormat={(time) => dayText(time / 1000)}
      xTitle={t('connectPage.fitness.axisDate')}
      lanes={lanes.map((lane) => ({ key: lane.key, ...meta[lane.key], values: lane.values }))}
      at={at}
      onAt={onAt}
      label={t('connectPage.fitness.wellnessLanes')}
      none={t('connectPage.fitness.none')}
    />
  );
}

export function LoadsPanel({ data, onPickDay }: { data: Loads } & PickDay) {
  const { t, i18n } = useTranslation();
  const dates = data.days.map((day) => day.date);
  return (
    <>
      <Chart
        kind="bar"
        categories={dates}
        tickLabels={monthTickLabels(dates, i18n.language)}
        series={[
          {
            name: t('connectPage.fitness.colLoad'),
            colour: 'var(--colour-chart-series)',
            values: data.days.map((day) => day.total),
          },
        ]}
        format={(value) => String(Math.round(value))}
        label={t('connectPage.fitness.dailyLoad')}
        xTitle={t('connectPage.fitness.axisMonth')}
        yTitle={t('connectPage.fitness.loadUnit')}
        empty={t('connectPage.fitness.noActivities')}
        none={t('connectPage.fitness.none')}
        {...(onPickDay
          ? {
              onPick: (i: number) => {
                const date = dates[i];
                if (date) onPickDay(date);
              },
            }
          : {})}
      />
      <p className="readout">
        {t('connectPage.fitness.totalLoad', {
          load: Math.round(data.total),
        })}
      </p>
    </>
  );
}

function ZonesPanel({ data }: { data: Zones }) {
  const { t } = useTranslation();
  const names = data.seconds.map(
    (_, i) => data.names[i] ?? t('connectPage.fitness.zone', { n: i + 1 })
  );
  const total = data.seconds.reduce((sum, seconds) => sum + seconds, 0);
  return (
    <Chart
      kind="stacked"
      categories={names}
      series={data.seconds.map((seconds, at) => ({
        name: names[at] ?? '',
        colour: zoneColour(at + 1),
        values: data.seconds.map((_, i) => (i === at ? seconds / 3600 : null)),
      }))}
      format={(hours) =>
        `${plainNumber(hours)} h · ${Math.round((hours * 3600 * 100) / (total || 1))}%`
      }
      label={t('connectPage.fitness.powerZones')}
      xTitle={t('connectPage.fitness.axisZone')}
      yTitle={`${t('connectPage.fitness.timeInZone')} (h)`}
      empty={t('connectPage.fitness.noZones')}
      none={t('connectPage.fitness.none')}
    />
  );
}

export const clock = (seconds: number) =>
  seconds >= 3600
    ? `${Math.floor(seconds / 3600)} h ${String(Math.floor((seconds % 3600) / 60)).padStart(2, '0')} min`
    : seconds >= 60
      ? `${Math.floor(seconds / 60)}:${String(Math.round(seconds % 60)).padStart(2, '0')}`
      : `${Math.round(seconds)} s`;

function NotDownloaded() {
  const { t } = useTranslation();
  return (
    <EmptyState
      title={t('connectPage.fitness.curveMissing')}
      detail={t('connectPage.fitness.curveMissingDetail')}
    />
  );
}

function PowerCurvePanel({ data }: { data: PowerCurve }) {
  const { t } = useTranslation();
  const curve = data.curve;
  if (!curve) return <NotDownloaded />;
  return (
    <Curve
      xs={curve.secs}
      ys={curve.watts}
      xTicks={DURATION_TICKS}
      xFormat={clock}
      yFormat={(value) => String(Math.round(value))}
      xTitle={t('connectPage.fitness.axisDuration')}
      yTitle={`${t('connectPage.chart.power')} (W)`}
      colour={streamColour('power')}
      label={t('connectPage.fitness.powerCurve')}
      empty={t('connectPage.fitness.noData')}
      readout={(secs, watts) =>
        `${clock(secs)} · ${t('connectPage.chart.power')} ${Math.round(watts)} W`
      }
    />
  );
}

const distanceText = (metres: number) => (metres >= 1000 ? `${metres / 1000} km` : `${metres} m`);

function PaceCurvePanel({ data }: { data: PaceCurve }) {
  const { t } = useTranslation();
  const curve = data.curve;
  if (!curve) return <NotDownloaded />;
  return (
    <Curve
      xs={curve.distances}
      ys={curve.times}
      xTicks={DISTANCE_TICKS}
      xFormat={distanceText}
      yFormat={clock}
      yUnit={{ kind: 'duration' }}
      xTitle={`${t('connectPage.facts.distance')} (m)`}
      yTitle={t('connectPage.facts.time')}
      colour={streamColour('pace')}
      label={t('connectPage.fitness.paceCurve')}
      empty={t('connectPage.fitness.noData')}
      readout={(metres, seconds) =>
        `${distanceText(metres)} · ${t('connectPage.facts.time')} ${clock(seconds)}`
      }
    />
  );
}

type EffortRow = {
  id: string;
  sport: string;
  /** The checkpoint in seconds or metres, for ordering. */
  checkpoint: number | null;
  effort: string;
  best: number | null;
  bestText: string;
  activityId: string | null;
  activity: string;
  missing: boolean;
};

const EFFORT_COLUMNS = ['sport', 'effort', 'best', 'activity'] as const;
type EffortColumn = (typeof EFFORT_COLUMNS)[number];
const EFFORT_DEFAULT: Ordering<EffortColumn> = { column: 'sport', descending: false };

/** The efforts as one row each, in the engine's order. */
export function effortRows(data: BestEfforts, missingText: string): EffortRow[] {
  return data.sports.flatMap((sport): EffortRow[] =>
    !sport.fetched
      ? [
          {
            id: sport.sport,
            sport: sport.sport,
            checkpoint: null,
            effort: missingText,
            best: null,
            bestText: '',
            activityId: null,
            activity: '',
            missing: true,
          },
        ]
      : sport.efforts.map((effort, at) => {
          const power = sport.sport === 'Ride';
          const best = power ? effort.value : effort.time;
          return {
            id: `${sport.sport}-${at}`,
            sport: sport.sport,
            checkpoint: effort.checkpoint,
            effort:
              effort.kind === 'duration'
                ? clock(effort.checkpoint)
                : `${effort.checkpoint / 1000} km`,
            best,
            bestText: best === null ? '' : power ? `${Math.round(best)} W` : clock(best),
            activityId: effort.activityId ?? null,
            activity: effort.activity?.name ?? effort.activityId ?? '',
            missing: false,
          };
        })
  );
}

function BestEffortsPanel({
  data,
  days,
  route,
  onRoute,
}: {
  data: BestEfforts;
  days: number;
  route: Route;
  onRoute: (route: Route) => void;
}) {
  const { t } = useTranslation();
  const labels = useTableLabels();
  const order = readTableOrder(route, 'efforts', EFFORT_COLUMNS, EFFORT_DEFAULT);
  const rows = orderRows(
    effortRows(data, t('connectPage.fitness.effortsMissing')),
    order,
    (row, column) =>
      column === 'sport'
        ? row.sport
        : column === 'effort'
          ? row.checkpoint
          : column === 'best'
            ? row.best
            : row.activity
  );
  const heads: Record<EffortColumn, ParseKeys> = {
    sport: 'connectPage.fitness.effortSport',
    effort: 'connectPage.fitness.effortEffort',
    best: 'connectPage.fitness.effortBest',
    activity: 'connectPage.fitness.effortActivity',
  };
  const columns: Column<EffortRow>[] = EFFORT_COLUMNS.map((column) => ({
    key: column,
    header: t(heads[column]),
    sortable: true,
    numeric: column === 'best',
    clip: column === 'activity',
    ...(column === 'activity'
      ? {
          cellProps: (row: EffortRow) => ({ title: row.activity }),
          text: (row: EffortRow) => row.activity,
        }
      : {}),
    cell: (row) =>
      column === 'sport' ? (
        row.sport
      ) : column === 'effort' ? (
        row.effort
      ) : column === 'best' ? (
        row.bestText
      ) : row.activityId ? (
        <a href={`#/activity/${encodeURIComponent(row.activityId)}`}>{row.activity}</a>
      ) : (
        row.activity
      ),
  }));
  return (
    <DataTable
      tableClassName="plain-table"
      label={t('connectPage.fitness.bestEfforts')}
      tableId="efforts"
      exportName={tableFileName('best-efforts', days === 0 ? 'all-time' : `${days}-days`)}
      labels={labels}
      columns={columns}
      rows={rows}
      rowKey={(row) => row.id}
      sort={sortProp(order)}
      onSort={(key) =>
        onRoute(
          writeTableOrder(
            route,
            'efforts',
            nextOrder(order, key as EffortColumn, false),
            EFFORT_DEFAULT
          )
        )
      }
    />
  );
}

export function ThresholdsPanel({ data }: { data: Screen }) {
  const { t } = useTranslation();
  const facts: [string, string | null][] = [
    [
      t('connectPage.fitness.cyclingFtp'),
      data.cyclingFtpSetting === null ? null : `${Math.round(data.cyclingFtpSetting)} W`,
    ],
    [
      t('connectPage.fitness.estimatedFtp'),
      data.ftpTrend.latestFtp === null ? null : `${Math.round(data.ftpTrend.latestFtp)} W`,
    ],
    [
      t('connectPage.fitness.runningLthr'),
      data.runningLthr === null ? null : `${Math.round(data.runningLthr)} bpm`,
    ],
    [t('connectPage.fitness.recentRides'), String(data.sportMix.rides)],
    [t('connectPage.fitness.recentRuns'), String(data.sportMix.runs)],
    [t('connectPage.fitness.recentSwims'), String(data.sportMix.swims)],
  ];
  return (
    <table className="plain-table" aria-label={t('connectPage.fitness.thresholds')}>
      <thead>
        <tr>
          <th scope="col">{t('connectPage.fitness.colThreshold')}</th>
          <th scope="col">{t('connectPage.fitness.colValue')}</th>
        </tr>
      </thead>
      <tbody>
        {facts.map(([label, value]) => (
          <tr key={label}>
            <th scope="row">{label}</th>
            <td>{value ?? t('connectPage.fitness.none')}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** The daily cycling eFTP the screen read carries, oldest first. */
export function EftpPanel({ data, wider }: { data: Screen } & Widen) {
  const { t } = useTranslation();
  if (data.ftpTrendCoverage === 'notFetched') {
    return (
      <RangeEmpty
        title={t('connectPage.fitness.wellnessNotFetched')}
        detail={t('connectPage.fitness.wellnessNotFetchedDetail')}
        wider={wider}
      />
    );
  }
  const history = data.ftpTrend.history;
  const days = data.ftpTrend.historyDays;
  return (
    <LineChart
      labels={days}
      lines={[{ className: 'line-c', values: history.map((point) => point.value) }]}
      names={[t('connectPage.fitness.estimatedFtp')]}
      format={(value) => `${Math.round(value)} W`}
      x={dateAxis(days)}
      xTitle={t('connectPage.fitness.axisDate')}
      yTitle={`${t('connectPage.fitness.estimatedFtp')} (W)`}
    />
  );
}

/** The ride each span's aerobic decoupling was read from. */
function DecouplingPanel({ data, wider }: { data: Screen } & Widen) {
  const { t } = useTranslation();
  const rows = decouplingRows(data.decouplingSources);
  if (rows.length === 0) {
    return (
      <RangeEmpty
        title={t('connectPage.fitness.noDecoupling')}
        detail={t('connectPage.fitness.noDecouplingDetail')}
        wider={wider}
      />
    );
  }
  return (
    <dl>
      {rows.map((row) => (
        <Fragment key={row.days}>
          <dt>{t('connectPage.fitness.days', { count: row.days })}</dt>
          <dd>
            {row.decoupling}% ·{' '}
            <a href={`#/activity/${encodeURIComponent(row.activityId)}`}>{row.name}</a> ·{' '}
            {dayTextOf(row.date)}
          </dd>
        </Fragment>
      ))}
    </dl>
  );
}

/** The latest day's fitness, fatigue, form and ramp as a strip of tiles above the charts. */
export function Tiles({ data }: { data: Wellness }) {
  const { t } = useTranslation();
  const at = data.days.findLastIndex((day) => day.ctl !== null || day.atl !== null);
  const latest = data.days[at];
  if (!latest) return null;
  const one = (value: number | null) => (value === null ? '' : value.toFixed(1));
  const before = data.days[at - 7];
  const change = (now: number | null | undefined, then: number | null | undefined) =>
    now == null || then == null
      ? undefined
      : { change: now - then, label: t('connectPage.fitness.vsLastWeek') };
  const form = data.form[at] ?? null;
  const formBefore = data.form[at - 7] ?? null;
  const tiles: [string, string, StatDelta | undefined][] = [
    [t('connectPage.facts.fitness'), one(latest.ctl), change(latest.ctl, before?.ctl)],
    [t('connectPage.fitness.fatigue'), one(latest.atl), change(latest.atl, before?.atl)],
    [t('connectPage.facts.form'), formText(form, data.formAsPercent), change(form, formBefore)],
    [
      t('connectPage.fitness.ramp'),
      one(latest.rampRate),
      change(latest.rampRate, before?.rampRate),
    ],
  ];
  return (
    <StatStrip id="fitness-tiles" label={t('connectPage.screens.fitness')}>
      {tiles
        .filter(([, value]) => value !== '')
        .map(([label, value, delta]) => (
          <StatTile key={label} label={label} value={value} delta={delta} />
        ))}
    </StatStrip>
  );
}

/** The latest day's form as a tile, its zone as a badge and the day under it, for the rail. */
export function FormNow({ data, wider }: { data: Wellness } & Widen) {
  const { t } = useTranslation();
  const at = data.form.findLastIndex((value) => value !== null);
  const zone = data.formZone[at] as FormZone | null | undefined;
  if (at < 0 || !zone) {
    return (
      <RangeEmpty
        title={t('connectPage.fitness.noData')}
        detail={t('connectPage.fitness.noDataDetail')}
        wider={wider}
      />
    );
  }
  return (
    <div id="form-now">
      <StatTile
        label={t('connectPage.facts.form')}
        value={formText(data.form[at] ?? null, data.formAsPercent)}
        badge={<Badge swatch={FORM_ZONE_COLOURS[zone]}>{t(`formZones.${zone}`)}</Badge>}
        note={data.days[at] ? dayTextOf(data.days[at].date) : undefined}
      />
    </div>
  );
}

/** Moving hours per week, stacked by the engine's sport families over the weeks the read holds. */
export function WeeklyHours({
  weeks,
  onPickWeek,
}: {
  weeks: Screen['weeklyHours'];
  /** The seven days from the picked week's start. */
  onPickWeek?: (days: string[]) => void;
}) {
  const { t, i18n } = useTranslation();
  const used = [...new Set(weeks.flatMap((week) => week.hours.map((entry) => entry.family)))];
  const hoursOf = (week: Screen['weeklyHours'][number], family: string) =>
    week.hours.find((entry) => entry.family === family)?.hours ?? 0;
  return (
    <Chart
      kind="stacked"
      categories={weeks.map((week) => week.weekStart)}
      tickLabels={monthTickLabels(
        weeks.map((week) => week.weekStart),
        i18n.language
      )}
      series={used.map((family) => ({
        name: t(`connectPage.families.${family}` as ParseKeys),
        colour: `var(--colour-sport-${family})`,
        values: weeks.map((week) => hoursOf(week, family)),
      }))}
      format={(hours) => `${plainNumber(hours)} h`}
      label={t('connectPage.fitness.hoursPerWeek')}
      xTitle={t('connectPage.fitness.axisMonth')}
      yTitle="h"
      empty={t('connectPage.fitness.noActivitiesSpan')}
      none={t('connectPage.fitness.none')}
      {...(onPickWeek
        ? {
            onPick: (i: number) => {
              const start = weeks[i]?.weekStart;
              if (start) onPickWeek(weekDays(start));
            },
          }
        : {})}
    />
  );
}

/** One panel's slot: its drawing once the phone answers, its reason in place if it could not. */
function Slot<T>({
  slot,
  part,
  panels,
  draw,
}: {
  slot: string;
  /** Names the drawing when one read feeds several panels. */
  part?: string;
  panels: Panels;
  draw: (data: T) => ReactNode;
}) {
  const held = panels[slot];
  return (
    <div id={`panel-${slot}${part ? `-${part}` : ''}`}>
      {held === undefined ? null : (
        <ReadBoundary
          method={slot}
          subject="connectPage.read.subject.fitness"
          resetKey={held.data}
        >
          <Reading
            read={held as ReadState<T> & { retry: () => void }}
            subject="connectPage.read.subject.fitness"
          >
            {draw}
          </Reading>
        </ReadBoundary>
      )}
    </div>
  );
}

function Choices({
  id,
  label,
  values,
  current,
  name,
  pick,
}: {
  id: string;
  label: string;
  values: readonly (number | string)[];
  current: number | string;
  name: (n: never) => string;
  pick: (n: never) => void;
}) {
  return (
    <SegmentedControl
      hideLabel
      id={id}
      label={label}
      value={String(current)}
      options={values.map((value) => ({ value: String(value), label: name(value as never) }))}
      onChange={(picked) => {
        const value = values.find((v) => String(v) === picked);
        if (value !== undefined) pick(value as never);
      }}
    />
  );
}

type Dot = Screen['loadDots'][number];

/** Each activity of the longest span as a dot by start and load; a click opens it. */
export function LoadDots({
  dots,
  trend,
  open,
  onOpen,
}: {
  dots: Dot[];
  trend: Screen['loadTrend'];
  open: string | null;
  onOpen: (id: string) => void;
}) {
  const { t } = useTranslation();
  const sorted = [...dots].sort(
    (a, b) => Date.parse(a.startDateLocal) - Date.parse(b.startDateLocal)
  );
  const families = dotFamilies(sorted);
  return (
    <Chart
      kind="scatter"
      categories={sorted.map((dot) => `${dayTextOf(dot.startDateLocal)} ${dot.name}`)}
      series={families.map((family) => ({
        name: t(`connectPage.families.${family}` as ParseKeys),
        colour: `var(--colour-sport-${family})`,
        values: sorted.map((dot) => (dot.family === family ? dot.load : null)),
      }))}
      format={(value) => String(Math.round(value))}
      label={t('connectPage.fitness.activitiesByLoad')}
      x={dateAxis(sorted.map((dot) => dot.startDateLocal.slice(0, 10)))}
      trend={loadTrendOnDateAxis(trend)}
      xTitle={t('connectPage.fitness.axisDate')}
      yTitle={`${t('connectPage.fitness.colLoad')} (${t('connectPage.fitness.loadUnit')})`}
      empty={t('connectPage.fitness.noActivitiesSpan')}
      none={t('connectPage.fitness.none')}
      picked={open === null ? null : sorted.findIndex((dot) => dot.activityId === open)}
      onPick={(i) => {
        const dot = sorted[i];
        if (dot) onOpen(dot.activityId);
      }}
    />
  );
}

/** The heatmap days as week columns per year; a click lists that day's activities. */
function Calendar({
  days,
  onPickDay,
}: {
  days: Screen['heatmap'];
  onPickDay: (date: string) => void;
}) {
  const { t } = useTranslation();
  const counts = new Map(days.map((day) => [day.date, day.activityCount]));
  return (
    <HeatCalendar
      days={days}
      dayText={(date) =>
        t('connectPage.fitness.dayActivities', {
          date: dayTextOf(date),
          count: counts.get(date) ?? 0,
        })
      }
      onPick={onPickDay}
      legend={{
        less: t('connectPage.fitness.calendarLess'),
        more: t('connectPage.fitness.calendarMore'),
      }}
      label={t('connectPage.fitness.calendar')}
      empty={t('connectPage.fitness.noCalendarDays')}
    />
  );
}

const km = (metres: number) => `${(metres / 1000).toFixed(0)} km`;

const MONTH_COLUMNS: readonly MonthColumn[] = ['month', 'count', 'duration', 'distance', 'load'];
const MONTH_DEFAULT: Ordering<MonthColumn> = { column: 'month', descending: true };

export function MonthsTable({
  months,
  route,
  onRoute,
}: {
  months: Screen['months'];
  route: Route;
  onRoute: (route: Route) => void;
}) {
  const { t, i18n } = useTranslation();
  const labels = useTableLabels();
  const order = readTableOrder(route, 'months', MONTH_COLUMNS, MONTH_DEFAULT);
  const rows = sortMonths(monthRows(months), order.column, order.descending ? 'desc' : 'asc');
  const heads: Record<MonthColumn, string> = {
    month: t('connectPage.fitness.colMonth'),
    count: t('connectPage.fitness.colActivities'),
    duration: t('connectPage.facts.time'),
    distance: t('connectPage.facts.distance'),
    load: t('connectPage.fitness.colLoad'),
  };
  const columns: Column<ReturnType<typeof monthRows>[number]>[] = MONTH_COLUMNS.map((column) => ({
    key: column,
    header: heads[column],
    sortable: true,
    numeric: column !== 'month',
    cell: (row) =>
      column === 'month'
        ? monthLabel(row.key, i18n.language)
        : column === 'count'
          ? (row.count ?? '')
          : column === 'duration'
            ? row.duration == null
              ? ''
              : clock(row.duration)
            : column === 'distance'
              ? row.distance == null
                ? ''
                : km(row.distance)
              : row.load == null
                ? ''
                : Math.round(row.load),
  }));
  return (
    <DataTable
      tableClassName="plain-table"
      label={t('connectPage.fitness.months')}
      tableId="months"
      exportName={tableFileName('fitness-months')}
      labels={labels}
      columns={columns}
      rows={rows}
      rowKey={(row) => row.key}
      sort={sortProp(order)}
      onSort={(key) =>
        onRoute(
          writeTableOrder(
            route,
            'months',
            nextOrder(order, key as MonthColumn, true),
            MONTH_DEFAULT
          )
        )
      }
    />
  );
}

type Comparison = Screen['seasonYear'];
type ComparisonRow = { id: string; label: string; cells: string[] };

function comparisonRow(id: string, label: string, data: Comparison): ComparisonRow {
  const now = data.currentStats;
  const before = data.previousStats;
  return {
    id,
    label,
    cells: [
      String(now.count),
      String(before.count),
      clock(now.totalDuration),
      clock(before.totalDuration),
      km(now.totalDistance),
      km(before.totalDistance),
      String(Math.round(now.totalTss)),
      String(Math.round(before.totalTss)),
    ],
  };
}

function Comparisons({ data }: { data: Screen }) {
  const { t } = useTranslation();
  const labels = useTableLabels();
  const measures = [
    t('connectPage.fitness.colActivities'),
    t('connectPage.facts.time'),
    t('connectPage.facts.distance'),
    t('connectPage.fitness.colLoad'),
  ];
  const columns: Column<ComparisonRow>[] = [
    {
      key: 'period',
      header: t('connectPage.fitness.period'),
      numeric: false,
      cell: (row) => row.label,
    },
    ...measures.flatMap((title, m): Column<ComparisonRow>[] =>
      [0, 1].map((before) => ({
        key: `${m}-${before}`,
        header: before ? t('connectPage.fitness.previousOf', { measure: title }) : title,
        numeric: true,
        defaultHidden: m === 0,
        cell: (row) => row.cells[m * 2 + before],
      }))
    ),
  ];
  return (
    <DataTable
      tableClassName="plain-table"
      label={t('connectPage.fitness.weekAndSeason')}
      tableId="comparisons"
      exportName={tableFileName('fitness-comparisons')}
      labels={labels}
      columns={columns}
      rows={[
        comparisonRow('week', t('connectPage.fitness.weekVsPrevious'), data.comparisons.week),
        comparisonRow('year', t('connectPage.fitness.yearVsPrevious'), data.seasonYear),
      ]}
      rowKey={(row) => row.id}
    />
  );
}

/** One period's time, distance and load, each against the same measure of its comparison. */
function CompactComparison({
  label,
  vs,
  data,
}: {
  label: string;
  /** What the period is compared with, such as "vs 7 days earlier". */
  vs: string;
  data: Comparison;
}) {
  const { t } = useTranslation();
  const now = data.currentStats;
  const before = data.previousStats;
  return (
    <div>
      <p data-kit="stat-label">{label}</p>
      <StatStrip label={label}>
        <StatTile
          label={t('connectPage.facts.time')}
          value={clock(now.totalDuration)}
          delta={{
            change: now.totalDuration - before.totalDuration,
            label: vs,
            size: clock,
          }}
        />
        <StatTile
          label={t('connectPage.facts.distance')}
          value={km(now.totalDistance)}
          delta={{
            change: now.totalDistance - before.totalDistance,
            label: vs,
            size: km,
          }}
        />
        <StatTile
          label={t('connectPage.fitness.colLoad')}
          value={String(Math.round(now.totalTss))}
          delta={{
            change: now.totalTss - before.totalTss,
            label: vs,
            size: (load) => String(Math.round(load)),
          }}
        />
      </StatStrip>
    </div>
  );
}

/** The week and the season as compact rows for the overview's right rail. */
function CompactComparisons({ data }: { data: Screen }) {
  const { t } = useTranslation();
  return (
    <>
      <CompactComparison
        label={t('connectPage.facts.thisWeek')}
        vs={t('connectPage.fitness.vsLastWeek')}
        data={data.comparisons.week}
      />
      <CompactComparison
        label={t('connectPage.fitness.yearToDate')}
        vs={t('connectPage.fitness.vsSamePointLastYear')}
        data={data.seasonYear}
      />
    </>
  );
}

/** The activities behind a picked day or week, read from what the screen already holds. */
export function DayPreview({ dots, onClose }: { dots: Dot[]; onClose: () => void }) {
  const { t } = useTranslation();
  if (dots.length === 0) return null;
  return (
    <section
      id="detail-pane"
      className="panel"
      aria-label={t('connectPage.fitness.openedActivity')}
    >
      {dots.map((dot) => (
        <article key={dot.activityId}>
          <h3>{dot.name}</h3>
          <dl>
            <dt>{t('connectPage.fitness.sport')}</dt>
            <dd>{dot.sportType}</dd>
            <dt>{t('connectPage.fitness.started')}</dt>
            <dd>{dot.startDateLocal.replace('T', ' ')}</dd>
            <dt>{t('connectPage.facts.time')}</dt>
            <dd>{clock(dot.movingTime)}</dd>
            <dt>{t('connectPage.facts.distance')}</dt>
            <dd>{km(dot.distance)}</dd>
            <dt>{t('connectPage.fitness.colLoad')}</dt>
            <dd>{Math.round(dot.load)}</dd>
          </dl>
          <LinkButton
            variant="primary"
            href={`#/activity/${encodeURIComponent(dot.activityId)}`}
          >
            {t('connectPage.fitness.openActivityPage')}
          </LinkButton>
        </article>
      ))}
      <Button variant="ghost" onClick={onClose}>
        {t('connectPage.fitness.close')}
      </Button>
    </section>
  );
}

/** The activities of the opened pick, each with its page one link away. */
function OpenedPane({
  dots,
  open,
  onClose,
}: {
  dots: readonly Dot[];
  open: string | null;
  onClose: () => void;
}) {
  const opened = openedIds(open).flatMap((id) => dots.filter((dot) => dot.activityId === id));
  return <DayPreview dots={opened} onClose={onClose} />;
}

export function FitnessPane({
  panels,
  route,
  choices,
  onChoose,
}: {
  panels: Panels;
  route: Route;
  choices: FitnessChoices;
  onChoose: (choices: FitnessChoices) => void;
}) {
  const { t } = useTranslation();
  const [wellnessAt, setWellnessAt] = useState<number | null>(null);
  const held = panels.screen?.data as Screen | undefined;
  const opened = openedIds(choices.open).length > 0;
  const pickDays = (days: string[]) => {
    const ids = dotsOnDays(held?.loadDots ?? [], days);
    if (ids.length > 0) onChoose({ ...choices, open: ids.join(OPEN_SEPARATOR) });
  };
  const pickDay = (date: string) => pickDays([date]);
  const power = choices.sport === 'Ride';
  const controls = fitnessControls(fitnessTabFor(route));
  const widerTo = widerPeriod(choices.period, new Date());
  const wider: Wider | undefined =
    widerTo === null
      ? undefined
      : {
          days: trailingDays(widerTo, new Date()),
          pick: () => onChoose({ ...choices, period: widerTo }),
        };
  const bestEffortDays = trailingDays(choices.period, new Date());
  const openActivity = (id: string) => onChoose({ ...choices, open: id });
  const closeOpened = () => onChoose({ ...choices, open: null });
  useEffect(() => {
    if (!opened) return undefined;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onChoose({ ...choices, open: null });
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });
  const card = (title: ReactNode, body: ReactNode, wide = false) => (
    <GridCell span={wide ? 2 : 1}>
      <Card>
        <CardHeader title={String(title)} />
        {body}
      </Card>
    </GridCell>
  );
  const comparisons = card(
    t('connectPage.fitness.weekAndSeason'),
    <Slot<Screen>
      slot="screen"
      part="comparisons"
      panels={panels}
      draw={(data) => <Comparisons data={data} />}
    />,
    true
  );
  const overview = (
    <>
      <Slot<Wellness> slot="wellness" panels={panels} draw={(data) => <Tiles data={data} />} />
      <div className="fitness-overview">
        <div className="fitness-timeline" id="fitness-timeline">
          {card(
            t('connectPage.fitness.fitnessFatigue'),
            <Slot<Wellness>
              slot="wellness"
              part="chart"
              panels={panels}
              draw={(data) => (
                <WellnessPanel
                  data={data}
                  at={wellnessAt}
                  onAt={setWellnessAt}
                  onPickDay={pickDay}
                  wider={wider}
                />
              )}
            />
          )}
          {card(
            t('connectPage.fitness.wellnessLanes'),
            <Slot<Wellness>
              slot="wellness"
              part="lanes"
              panels={panels}
              draw={(data) => (
                <WellnessLanes data={data} at={wellnessAt} onAt={setWellnessAt} wider={wider} />
              )}
            />
          )}
          {card(
            t('connectPage.fitness.activitiesByLoad'),
            <Slot<Screen>
              slot="screen"
              part="dots"
              panels={panels}
              draw={(data) => (
                <LoadDots
                  dots={data.loadDots}
                  trend={data.loadTrend}
                  open={choices.open}
                  onOpen={openActivity}
                />
              )}
            />
          )}
        </div>
        <aside
          className="fitness-rail"
          id="fitness-rail"
          aria-label={t('connectPage.facts.thisWeek')}
        >
          {card(
            t('connectPage.facts.form'),
            <Slot<Wellness>
              slot="wellness"
              part="form-now"
              panels={panels}
              draw={(data) => <FormNow data={data} wider={wider} />}
            />
          )}
          {card(
            t('connectPage.fitness.weekAndSeason'),
            <Slot<Screen>
              slot="screen"
              part="comparisons"
              panels={panels}
              draw={(data) => <CompactComparisons data={data} />}
            />
          )}
        </aside>
      </div>
    </>
  );
  const calendar = (
    <PageGrid>
      {card(
        t('connectPage.fitness.calendar'),
        <Slot<Screen>
          slot="screen"
          part="calendar"
          panels={panels}
          draw={(data) => <Calendar days={data.heatmap} onPickDay={pickDay} />}
        />,
        true
      )}
      {comparisons}
      {card(
        t('connectPage.fitness.months'),
        <Slot<Screen>
          slot="screen"
          part="months"
          panels={panels}
          draw={(data) => <MonthsTable months={data.months} route={route} onRoute={go} />}
        />
      )}
    </PageGrid>
  );
  const performance = (
    <PageGrid>
      {power
        ? card(
            t('connectPage.fitness.powerCurve'),
            <Slot<PowerCurve>
              slot="powerCurve"
              panels={panels}
              draw={(data) => <PowerCurvePanel data={data} />}
            />,
            true
          )
        : card(
            t('connectPage.fitness.paceCurve'),
            <Slot<PaceCurve>
              slot="paceCurve"
              panels={panels}
              draw={(data) => <PaceCurvePanel data={data} />}
            />,
            true
          )}
      <GridCell span={2}>
        <Card>
          <CardHeader title={t('connectPage.fitness.bestEfforts')} />
          <Slot<BestEfforts>
            slot="bestEfforts"
            panels={panels}
            draw={(data) => (
              <BestEffortsPanel data={data} days={bestEffortDays} route={route} onRoute={go} />
            )}
          />
        </Card>
      </GridCell>
    </PageGrid>
  );
  const trends = (
    <PageGrid>
      {card(
        power ? t('connectPage.fitness.powerZones') : t('connectPage.fitness.heartRateZones'),
        <Slot<Zones> slot="zones" panels={panels} draw={(data) => <ZonesPanel data={data} />} />
      )}
      {card(
        t('connectPage.fitness.thresholds'),
        <Slot<Screen>
          slot="screen"
          panels={panels}
          draw={(data) => <ThresholdsPanel data={data} />}
        />
      )}
      {card(
        t('connectPage.fitness.estimatedFtp'),
        <Slot<Screen>
          slot="screen"
          part="eftp"
          panels={panels}
          draw={(data) => <EftpPanel data={data} wider={wider} />}
        />,
        true
      )}
      {card(
        t('connectPage.fitness.decoupling'),
        <Slot<Screen>
          slot="screen"
          part="decoupling"
          panels={panels}
          draw={(data) => <DecouplingPanel data={data} wider={wider} />}
        />
      )}
      {card(
        t('connectPage.fitness.hoursPerWeek'),
        <Slot<Screen>
          slot="screen"
          part="hours"
          panels={panels}
          draw={(data) => <WeeklyHours weeks={data.weeklyHours} onPickWeek={pickDays} />}
        />
      )}
      {card(
        t('connectPage.fitness.dailyLoad'),
        <Slot<Loads>
          slot="loads"
          panels={panels}
          draw={(data) => <LoadsPanel data={data} onPickDay={pickDay} />}
        />
      )}
    </PageGrid>
  );
  const toolbar = (
    <div className="toolbar">
      {controls.range ? (
        <PeriodPicker
          value={choices.period}
          extras={['last42Days']}
          onChange={(period) => onChoose({ ...choices, period })}
        />
      ) : null}
      {controls.sport ? (
        <Choices
          id="sport"
          label={t('connectPage.fitness.sport')}
          values={FITNESS_SPORTS}
          current={choices.sport}
          name={(n: FitnessChoices['sport']) => t(`activityTypes.${n}`)}
          pick={(n: string) => onChoose({ ...choices, sport: n as FitnessChoices['sport'] })}
        />
      ) : null}
    </div>
  );
  const withToolbar = (panel: ReactNode) => (
    <>
      {toolbar}
      {panel}
    </>
  );
  return (
    <section id="fitness-page">
      <div className="fitness-layout" data-opened={opened || undefined}>
        <Tabs
          label={t('connectPage.screens.fitness')}
          items={[
            {
              id: 'overview',
              label: t('connectPage.fitness.tabOverview'),
              panel: withToolbar(overview),
            },
            {
              id: 'calendar',
              label: t('connectPage.fitness.tabCalendar'),
              panel: withToolbar(calendar),
            },
            {
              id: 'performance',
              label: t('connectPage.fitness.tabPerformance'),
              panel: withToolbar(performance),
            },
            { id: 'trends', label: t('connectPage.fitness.tabTrends'), panel: withToolbar(trends) },
          ]}
        />
        {opened ? (
          <aside className="fitness-opened" aria-label={t('connectPage.fitness.openedActivity')}>
            <Slot<Screen>
              slot="screen"
              part="opened"
              panels={panels}
              draw={(data) => (
                <OpenedPane dots={data.loadDots} open={choices.open} onClose={closeOpened} />
              )}
            />
          </aside>
        ) : null}
      </div>
    </section>
  );
}
