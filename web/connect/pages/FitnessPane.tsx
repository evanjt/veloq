// The fitness page, drawn from the engine's numbers. Charts are SVG in the
// page's colour variables, each with a readout that follows the pointer.

import type { ParseKeys } from 'i18next';
import { Fragment, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

import {
  dotsOnDays,
  OPEN_SEPARATOR,
  openedIds,
  decouplingRows,
  formText,
  formZoneBands,
  loadTrendOnDateAxis,
  type FormZone,
  dotFamilies,
  wellnessLanes,
  thresholdLanes,
  type FitnessChoices,
  type HrvDayNote,
} from '../dashboard';
import { Chart, type XValues } from '../charts/Chart';
import { fitnessColours, formZoneColour, wellnessColour } from '../charts/colours';
import { Lanes } from '../charts/Lanes';
import { alignPreviousYear, marksOf, type Mark } from '../fitnessOverlay';
import { write } from '../router';
import { THRESHOLDS_SCREEN } from '../settings';
import {
  Badge,
  Button,
  Switch,
  LinkButton,
  Card,
  CardHeader,
  EmptyState,
  StatStrip,
  StatTile,
  deltaText,
  type StatDelta,
} from '../ui';
import { PageHeader } from '../ui/PageHeader';
import { PeriodPicker } from '../ui/PeriodPicker';
import { changesOf } from '../comparison';
import {
  axisDuration as clock,
  dayText,
  dayTextOf,
  km as distance,
  metricUnits,
  paceText,
  plainNumber,
  weightUnit,
  weightValue,
} from '../format';
import { widerPeriod } from '../fitness';
import { trailingDays } from '../period';
import type { ReadState } from '../query';
import type { Methods } from '../schema';
import type { Panels } from '../fitnessReads';
import { ReadBoundary, Reading } from '../shell/StatePanes';

type Wellness = Methods['fitness.wellness']['result'];
type WellnessDay = Wellness['days'][number];
type Screen = Methods['fitness.screen']['result'];
type Thresholds = Methods['settings.thresholdHistory']['result'];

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
  previous,
}: { data: Wellness; previous?: Wellness | null } & Crosshair & PickDay & Widen) {
  const { t } = useTranslation();
  const days = data.days.map((day) => day.date);
  const earlier = previous ? alignPreviousYear(days, previous) : null;
  const thisYear = (days[days.length - 1] ?? '').slice(0, 4);
  const lastYear = String(Number(thisYear) - 1);
  const faded = (colour: string) => `color-mix(in srgb, ${colour} 45%, transparent)`;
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
        labels={days.map(dayTextOf)}
        lines={[
          { className: 'line-a', values: data.days.map((day) => day.ctl) },
          { className: 'line-b', values: data.days.map((day) => day.atl) },
          { className: 'line-c', values: data.form },
          ...(earlier
            ? [
                { className: 'line-a', values: earlier.fitness },
                { className: 'line-c', values: earlier.form },
              ]
            : []),
        ]}
        names={[
          earlier
            ? t('connectPage.fitness.inYear', {
                figure: t('connectPage.facts.fitness'),
                year: thisYear,
              })
            : t('connectPage.facts.fitness'),
          t('connectPage.fitness.fatigue'),
          `${earlier ? t('connectPage.fitness.inYear', { figure: t('connectPage.facts.form'), year: thisYear }) : t('connectPage.facts.form')}${data.formAsPercent ? ' (%)' : ''}`,
          ...(earlier
            ? [
                t('connectPage.fitness.inYear', {
                  figure: t('connectPage.facts.fitness'),
                  year: lastYear,
                }),
                t('connectPage.fitness.inYear', {
                  figure: t('connectPage.facts.form'),
                  year: lastYear,
                }),
              ]
            : []),
        ]}
        format={plainNumber}
        colours={[
          fitnessColours.fitness,
          fitnessColours.fatigue,
          'var(--primary)',
          ...(earlier ? [faded(fitnessColours.fitness), faded('var(--primary)')] : []),
        ]}
        bands={bands}
        x={dateAxis(days)}
        xTitle={t('connectPage.fitness.axisDate')}
        yTitle={t('connectPage.fitness.loadUnit')}
      />
      {note ? <RangeEmpty title={t(note[0])} detail={t(note[1])} wider={wider} /> : null}
    </>
  );
}

/**
 * The HRV lane's name at each day, and its name while nothing is under the pointer: the
 * latest day that holds a reading, so the source of the figure on show is never left out.
 */
function hrvLabels(
  days: readonly HrvDayNote[],
  values: readonly number[],
  t: (key: ParseKeys) => string
): { labels: (string | null)[]; name?: string } {
  const labels = days.map((day) =>
    day.method ? [t(day.method), day.source ? t(day.source) : null].filter(Boolean).join(' ') : null
  );
  const latest = values.reduce((found, value, n) => (Number.isFinite(value) ? n : found), -1);
  const name = latest >= 0 ? labels[latest] : null;
  return name ? { labels, name } : { labels };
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
      unit: weightUnit(),
      colour: 'var(--colour-chart-series)',
    },
  } as const;
  return (
    <Lanes
      xs={dates.map((date) => Date.parse(date))}
      xKind="time"
      xFormat={(time) => dayText(time / 1000)}
      xTitle={t('connectPage.fitness.axisDate')}
      lanes={lanes.map((lane) => ({
        key: lane.key,
        ...meta[lane.key],
        values: lane.key === 'weight' ? lane.values.map(weightValue) : lane.values,
        ...(lane.days ? hrvLabels(lane.days, lane.values, t) : {}),
      }))}
      at={at}
      onAt={onAt}
      label={t('connectPage.fitness.wellnessLanes')}
      none={t('connectPage.fitness.none')}
    />
  );
}

/**
 * The cycling eFTP and, for a running or swimming page, its threshold pace, over the wellness days
 * so they share the axis and the crosshair of the wellness lanes. The thresholds they come from
 * are on the thresholds screen, which the lanes link to.
 */
function ThresholdLanesPanel({
  data,
  days,
  sport,
  at,
  onAt,
}: { data: Thresholds; days: readonly WellnessDay[]; sport: string } & Crosshair) {
  const { t } = useTranslation();
  if (days.length === 0) {
    return (
      <RangeEmpty
        title={t('connectPage.fitness.noWellness')}
        detail={t('connectPage.fitness.noWellnessDetail')}
      />
    );
  }
  const meta = {
    eftp: {
      name: t('connectPage.fitness.estimatedFtp'),
      colour: 'var(--primary)',
      format: plainNumber,
    },
    pace: {
      name: t('connectPage.settings.thresholds.fields.thresholdPace'),
      colour: 'var(--colour-chart-series)',
      format: paceText,
    },
  } as const;
  const lanes = thresholdLanes(
    days.map((day) => day.date),
    data,
    sport,
    metricUnits()
  );
  return (
    <>
      <Lanes
        xs={days.map((day) => Date.parse(day.date))}
        xKind="time"
        xFormat={(time) => dayText(time / 1000)}
        xTitle={t('connectPage.fitness.axisDate')}
        lanes={lanes.map((lane) => ({
          key: lane.key,
          name: meta[lane.key].name,
          unit: lane.unit,
          colour: meta[lane.key].colour,
          values: lane.values,
          format: meta[lane.key].format,
        }))}
        at={at}
        onAt={onAt}
        label={t('connectPage.fitness.thresholds')}
        none={t('connectPage.fitness.none')}
      />
      {data.eftp.coverage === 'notFetched' ? (
        <RangeEmpty
          title={t('connectPage.fitness.wellnessNotFetched')}
          detail={t('connectPage.fitness.wellnessNotFetchedDetail')}
        />
      ) : null}
      {data.activityCoverage === 'notFetched' && lanes.some((lane) => lane.key === 'pace') ? (
        <EmptyState title={t('connectPage.fitness.effortsMissing')} />
      ) : null}
      <LinkButton href={write({ screen: 'settings', id: THRESHOLDS_SCREEN, query: [] })}>
        {t('connectPage.settings.rows.thresholds')}
      </LinkButton>
    </>
  );
}

/** The ride each span's aerobic decoupling was read from, one row a span. */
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
    <table className="plain-table" aria-label={t('connectPage.fitness.decoupling')}>
      <thead>
        <tr>
          <th scope="col">{t('connectPage.fitness.period')}</th>
          <th scope="col">{t('connectPage.insights.colDay')}</th>
          <th scope="col">{t('connectPage.fitness.effortActivity')}</th>
          <th scope="col" data-numeric>
            {t('connectPage.fitness.decoupling')}
          </th>
        </tr>
      </thead>
      <tbody>
        {rows.map((row) => (
          <tr key={row.days}>
            <th scope="row">{t('connectPage.fitness.days', { count: row.days })}</th>
            <td>{dayTextOf(row.date)}</td>
            <td>
              <a href={`#/activity/${encodeURIComponent(row.activityId)}`}>{row.name}</a>
            </td>
            <td data-numeric>{row.decoupling}%</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/**
 * The latest day's fitness, fatigue, form and ramp as a strip of tiles above the charts. Form is
 * shown here once: its zone as a badge and the day it was read under the figure.
 */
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
  const zone = data.formZone[at] as FormZone | null | undefined;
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
  const formLabel = t('connectPage.facts.form');
  return (
    <StatStrip id="fitness-tiles" label={t('connectPage.screens.fitness')}>
      {tiles
        .filter(([, value]) => value !== '')
        .map(([label, value, delta]) =>
          label === formLabel && form !== null ? (
            <StatTile
              key={label}
              label={label}
              value={value}
              delta={delta}
              badge={
                zone ? (
                  <Badge swatch={FORM_ZONE_COLOURS[zone]}>{t(`formZones.${zone}`)}</Badge>
                ) : undefined
              }
              note={dayTextOf(latest.date)}
            />
          ) : (
            <StatTile key={label} label={label} value={value} delta={delta} />
          )
        )}
    </StatStrip>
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
        <ReadBoundary method={slot} subject="connectPage.read.subject.fitness" resetKey={held.data}>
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

type Dot = Mark;

/** Each activity of the page's period as a dot by start and load; a click opens it. */
export function LoadDots({
  dots,
  trend,
  open,
  onOpen,
}: {
  dots: Dot[];
  trend?: Screen['loadTrend'];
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
      trend={loadTrendOnDateAxis(trend ?? null)}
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

const km = (metres: number) => distance(metres) ?? '';

type Comparison = Screen['seasonYear'];

/** One period's time, distance and load, each against the same measure of its comparison. */
export function comparisonFigures(
  data: Comparison,
  vs: string,
  t: (
    key: 'connectPage.facts.time' | 'connectPage.facts.distance' | 'connectPage.fitness.colLoad'
  ) => string
): [string, string, StatDelta | undefined][] {
  const now = data.currentStats;
  const before = data.previousStats;
  const changes = changesOf(data);
  const load = (value: number) => String(Math.round(value));
  return [
    [
      t('connectPage.facts.time'),
      clock(now.totalDuration),
      changes.figures
        ? { change: now.totalDuration - before.totalDuration, label: vs, size: clock }
        : undefined,
    ],
    [
      t('connectPage.facts.distance'),
      km(now.totalDistance),
      changes.figures
        ? { change: now.totalDistance - before.totalDistance, label: vs, size: km }
        : undefined,
    ],
    [
      t('connectPage.fitness.colLoad'),
      load(now.totalTss),
      changes.figures && changes.load
        ? { change: now.totalTss - before.totalTss, label: vs, size: load }
        : undefined,
    ],
  ];
}

/** The reason a comparison draws no change, or nothing where every change is drawn. */
function ChangeNote({ data }: { data: Comparison }) {
  const { t } = useTranslation();
  const note = changesOf(data).note;
  if (!note) return null;
  return (
    <p data-kit="stat-note" className="fitness-change-note">
      {note.key === 'partial'
        ? t('connectPage.periods.partial')
        : t('connectPage.volume.loadless', { n: note.n })}
    </p>
  );
}

/** This week's time, distance and load against the seven days before, under the tiles. */
function WeekStrip({ data }: { data: Screen }) {
  const { t } = useTranslation();
  const label = t('connectPage.facts.thisWeek');
  const figures = comparisonFigures(data.comparisons.week, t('connectPage.fitness.vsLastWeek'), t);
  return (
    <div id="fitness-week" className="fitness-strip">
      <p data-kit="stat-label">{label}</p>
      <StatStrip label={label}>
        {figures.map(([name, value, delta]) => (
          <StatTile key={name} label={name} value={value} delta={delta} />
        ))}
      </StatStrip>
      <ChangeNote data={data.comparisons.week} />
    </div>
  );
}

/**
 * The year to date against the same point last year, as bare figures in one row: the frame around
 * them carries the title.
 */
function YearStrip({ data }: { data: Screen }) {
  const { t } = useTranslation();
  const figures = comparisonFigures(
    data.seasonYear,
    t('connectPage.fitness.vsSamePointLastYear'),
    t
  );
  return (
    <>
      <dl id="fitness-year" className="fitness-figures">
        {figures.map(([name, value, delta]) => {
          const change = delta ? deltaText(delta.change, delta.size) : null;
          return (
            <div key={name}>
              <dt data-kit="stat-label">{name}</dt>
              <dd className="figure">{value}</dd>
              {delta && change ? (
                <dd data-kit="stat-delta" data-trend={change.trend}>
                  {change.text} {delta.label}
                </dd>
              ) : null}
            </div>
          );
        })}
      </dl>
      <ChangeNote data={data.seasonYear} />
    </>
  );
}

/** The activities behind a picked day or week, read from what the screen already holds. */
function DayPreview({ dots, onClose }: { dots: Dot[]; onClose: () => void }) {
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
          <LinkButton variant="primary" href={`#/activity/${encodeURIComponent(dot.activityId)}`}>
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
  choices,
  onChoose,
  views,
}: {
  panels: Panels;
  choices: FitnessChoices;
  onChoose: (choices: FitnessChoices) => void;
  /** The saved views control of the page header. */
  views?: ReactNode;
}) {
  const { t } = useTranslation();
  const [wellnessAt, setWellnessAt] = useState<number | null>(null);
  const marksAnswer = panels.marks?.data as Methods['fitness.activities']['result'] | undefined;
  const marks = useMemo(() => (marksAnswer ? marksOf(marksAnswer) : []), [marksAnswer]);
  const thresholds = panels.thresholds?.data as Thresholds | undefined;
  const wellnessDays = (panels.wellness?.data as Wellness | undefined)?.days;
  // The lanes carry the eFTP once the history answers beside the wellness days they share.
  const laned = thresholds !== undefined && wellnessDays !== undefined;
  const opened = openedIds(choices.open).length > 0;
  const pickDays = (days: string[]) => {
    const ids = dotsOnDays(marks, days);
    if (ids.length > 0) onChoose({ ...choices, open: ids.join(OPEN_SEPARATOR) });
  };
  const pickDay = (date: string) => pickDays([date]);
  const widerTo = widerPeriod(choices.period, new Date());
  const wider: Wider | undefined =
    widerTo === null
      ? undefined
      : {
          days: trailingDays(widerTo, new Date()),
          pick: () => onChoose({ ...choices, period: widerTo }),
        };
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
  // A frame on the overview: one card at the page's width, titled once.
  const frame = (title: string, body: ReactNode) => (
    <Card>
      <CardHeader title={title} />
      {body}
    </Card>
  );
  const overview = (
    <div className="fitness-overview" id="fitness-overview" data-testid="fitness-overview">
      <Slot<Wellness> slot="wellness" panels={panels} draw={(data) => <Tiles data={data} />} />
      <Slot<Screen>
        slot="screen"
        part="week"
        panels={panels}
        draw={(data) => <WeekStrip data={data} />}
      />
      {frame(
        t('connectPage.fitness.fitnessFatigue'),
        <>
          <Switch
            id="fitness-last-year"
            label={t('connectPage.fitness.lastYear')}
            checked={choices.lastYear}
            onChange={(on) => onChoose({ ...choices, lastYear: on })}
          />
          <Slot<Wellness>
            slot="wellness"
            part="chart"
            panels={panels}
            draw={(data) => (
              <WellnessPanel
                data={data}
                previous={
                  choices.lastYear
                    ? ((panels.lastYear?.data as Wellness | undefined) ?? null)
                    : null
                }
                at={wellnessAt}
                onAt={setWellnessAt}
                onPickDay={pickDay}
                wider={wider}
              />
            )}
          />
          {choices.lastYear ? (
            <Slot<Wellness> slot="lastYear" part="status" panels={panels} draw={() => null} />
          ) : null}
        </>
      )}
      {frame(
        t('connectPage.fitness.activitiesByLoad'),
        <Slot<Methods['fitness.activities']['result']>
          slot="marks"
          part="dots"
          panels={panels}
          draw={() => <LoadDots dots={marks} open={choices.open} onOpen={openActivity} />}
        />
      )}
      {frame(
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
      {laned
        ? frame(
            t('connectPage.fitness.thresholds'),
            <ThresholdLanesPanel
              data={thresholds}
              days={wellnessDays}
              sport={choices.sport}
              at={wellnessAt}
              onAt={setWellnessAt}
            />
          )
        : null}
      <div className="fitness-foot">
        {frame(
          t('connectPage.fitness.yearToDate'),
          <Slot<Screen>
            slot="screen"
            part="year"
            panels={panels}
            draw={(data) => <YearStrip data={data} />}
          />
        )}
        {frame(
          t('connectPage.fitness.decoupling'),
          <Slot<Screen>
            slot="screen"
            part="decoupling"
            panels={panels}
            draw={(data) => <DecouplingPanel data={data} wider={wider} />}
          />
        )}
      </div>
    </div>
  );
  const toolbar = (
    <div className="fitness-head">
      <PageHeader
        views={views}
        start={
          <>
            <PeriodPicker
              value={choices.period}
              extras={['last42Days']}
              onChange={(period) => onChoose({ ...choices, period })}
            />
          </>
        }
      />
    </div>
  );
  return (
    <section id="fitness-page">
      <div className="fitness-layout" data-opened={opened || undefined}>
        <div className="fitness-main">
          {toolbar}
          {overview}
        </div>
        {opened ? (
          <aside className="fitness-opened" aria-label={t('connectPage.fitness.openedActivity')}>
            <OpenedPane dots={marks} open={choices.open} onClose={closeOpened} />
          </aside>
        ) : null}
      </div>
    </section>
  );
}
