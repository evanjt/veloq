// Comparing two to ten rows of a table: the selection a shift-click or a
// ctrl-click builds, its place in the hash, and the rows of the compare table.
// Pure, so a test drives it without a browser.

import type { ParseKeys } from 'i18next';

import type { ChartData } from './chart';
import type { LatLng } from './fit';
import { clock, km, kmh } from './format';
import type { Card, Detail } from './feedReads';

export const MAX_COMPARED = 10;

export type Selection = { ids: readonly string[]; anchor?: string | null };
export type Mode = 'single' | 'range' | 'toggle';
export type Selected = { ids: string[]; dropped: string[] };

const cap = (ids: string[]): Selected => {
  const dropped = ids.slice(0, Math.max(0, ids.length - MAX_COMPARED));
  return { ids: ids.slice(dropped.length), dropped };
};

/**
 * The selection after a click on `id` among the rows shown in `order`. A plain
 * click selects that row alone. A range runs from the anchor to the row, in the
 * direction of the click. A toggle adds or removes one row, starting from the
 * anchor when nothing is selected yet. Past four the oldest are dropped, and
 * `dropped` names them.
 */
export function select(
  current: Selection,
  order: readonly string[],
  id: string,
  mode: Mode
): Selected {
  if (mode === 'single') return { ids: [id], dropped: [] };
  if (mode === 'range') {
    const from = current.anchor ? order.indexOf(current.anchor) : -1;
    const to = order.indexOf(id);
    if (from < 0 || to < 0) return { ids: [id], dropped: [] };
    const span = order.slice(Math.min(from, to), Math.max(from, to) + 1);
    return cap(to < from ? span.reverse() : span);
  }
  const held = current.ids.length === 0 && current.anchor ? [current.anchor] : [...current.ids];
  if (held.includes(id)) return { ids: held.filter((held) => held !== id), dropped: [] };
  return cap([...held, id]);
}

/** The `ids` query value, or null with fewer than two to compare. */
export function writeIds(ids: readonly string[]): string | null {
  return ids.length < 2 ? null : ids.map(encodeURIComponent).join(',');
}

/** The `ids` query value of a selection of any size, or null when nothing is selected. */
export function writeSelection(ids: readonly string[]): string | null {
  return ids.length === 0 ? null : ids.map(encodeURIComponent).join(',');
}

/** The ids a query value names: no repeats, none empty, at most ten. */
export function readIds(value: string | null): string[] {
  if (!value) return [];
  const ids: string[] = [];
  for (const part of value.split(',')) {
    let id: string;
    try {
      id = decodeURIComponent(part);
    } catch {
      continue;
    }
    if (id && !ids.includes(id)) ids.push(id);
  }
  return ids.slice(0, MAX_COMPARED);
}

/** The chart and map colour class of the n-th compared activity, from the page's palette. */
export const compareColour = (at: number) => `line-${at % MAX_COMPARED}`;

/** One compared id and the colour class its row, chart line and map track share. */
export type Compared = { id: string; colour: string };

/** The ids an `ids` query value names past the `max` a kind compares, which the page names as dropped. */
export function droppedPast(value: string | null, max: number): string[] {
  return (value ?? '')
    .split(',')
    .filter((part) => part !== '')
    .slice(max);
}

/** The least a compared set holds; removing below it would leave nothing to compare. */
export const MIN_COMPARED = 2;

/**
 * The set after `id` is taken out, with the elapsed seconds of the others kept at their places.
 * A set at the least size is returned as it is.
 */
export function withoutCompared(
  ids: readonly string[],
  elapsed: readonly (number | null)[],
  id: string
): { ids: string[]; elapsed: (number | null)[] } {
  const at = ids.indexOf(id);
  if (at < 0 || ids.length <= MIN_COMPARED) return { ids: [...ids], elapsed: [...elapsed] };
  return {
    ids: ids.filter((_, place) => place !== at),
    elapsed: elapsed.filter((_, place) => place !== at),
  };
}

/** The ids past the tenth, which a set leaves out and the page names. */
export const compareOverflow = (ids: readonly string[]): string[] => ids.slice(MAX_COMPARED);

/** The compared set a selection names: nothing below two, at most ten, colours by place. */
export function compareSet(ids: readonly string[]): Compared[] {
  if (ids.length < 2) return [];
  return ids.slice(0, MAX_COMPARED).map((id, at) => ({ id, colour: compareColour(at) }));
}

/**
 * The colour class of `id` by its place in the selection, one or more: the chart
 * line and the map track of an attempt share it, so a lone selected attempt has
 * one colour in both. Null when the id is not among the first ten selected.
 */
export function attemptColour(id: string, selected: readonly string[]): string | null {
  const at = selected.slice(0, MAX_COMPARED).indexOf(id);
  return at < 0 ? null : compareColour(at);
}

/** An attempt on a route as the route's attempts answer lists it: its activity and its date in epoch seconds. */
export type AttemptDate = { activityId: string; date: number };

/**
 * The ids an attempt is compared with: the activity itself first, then the
 * `count` most recent attempts on the route before it, newest first. Attempts
 * after it are left out. Empty when the route holds no attempt for the
 * activity, or when no attempt comes before it.
 */
export function lastAttemptIds(
  attempts: readonly AttemptDate[],
  activityId: string,
  count = 3
): string[] {
  const current = attempts.find((attempt) => attempt.activityId === activityId);
  if (!current) return [];
  const before = attempts
    .filter((attempt) => attempt.activityId !== activityId && attempt.date < current.date)
    .sort((a, b) => b.date - a.date)
    .slice(0, count)
    .map((attempt) => attempt.activityId);
  return before.length === 0 ? [] : [activityId, ...before];
}

/** A row of a section's pass table or a route's attempt table. */
export type PassRow = { id: string; elapsed?: number | null };

/** The table's rows in their order, each with its compare colour or null when not selected. */
export function passTableRows<T extends PassRow>(
  rows: readonly T[],
  set: readonly Compared[]
): (T & { colour: string | null })[] {
  const colours = new Map(set.map((entry) => [entry.id, entry.colour]));
  return rows.map((row) => ({ ...row, colour: colours.get(row.id) ?? null }));
}

/**
 * The activity chart's lines for a compared set, in selection order: one per
 * id whose streams carry `key`, each in the colour the table row has.
 */
export function compareSeries(
  set: readonly Compared[],
  streams: Readonly<Record<string, ChartData | null | undefined>>,
  key: string
): (Compared & { data: ChartData })[] {
  const lines: (Compared & { data: ChartData })[] = [];
  for (const entry of set) {
    const data = streams[entry.id];
    if (data && data.series[key]) lines.push({ ...entry, data });
  }
  return lines;
}

/** A compared track: its vertices as latitude and longitude, with the colour its row has. */
export type Track = { id: string; colour: string; points: readonly LatLng[] };

/** What the map slot is handed: each compared id's track with its colour; an empty track is left out. */
export function compareTracks(
  set: readonly Compared[],
  points: Readonly<Record<string, readonly LatLng[] | undefined>>
): Track[] {
  const tracks: Track[] = [];
  for (const entry of set) {
    const own = points[entry.id];
    if (own && own.length > 0) tracks.push({ ...entry, points: own });
  }
  return tracks;
}

/** What a pass or an attempt adds to a card: its elapsed seconds. */
export type Pass = { elapsed?: number | null };

export type CompareCell = { text: string | null; best: boolean };
export type CompareRow = { label: ParseKeys; cells: CompareCell[] };

const whole = (unit: string) => (value: number | null | undefined) =>
  value == null ? null : `${Math.round(value)} ${unit}`.trim();

const minutes = (seconds: number) =>
  `${Math.floor(seconds / 60)}:${String(Math.round(seconds % 60)).padStart(2, '0')}`;

type Spec = {
  label: ParseKeys;
  value: (
    card: Card,
    detail: Detail | undefined,
    pass: Pass | undefined
  ) => number | null | undefined;
  text: (value: number | null | undefined) => string | null;
  best: 'max' | 'min' | null;
};

const SPECS: Spec[] = [
  { label: 'connectPage.facts.distance', value: (c) => c.distance, text: km, best: 'max' },
  {
    label: 'connectPage.facts.movingTime',
    value: (c, d) => d?.movingTime ?? c.movingTime,
    text: clock,
    best: 'min',
  },
  {
    label: 'connectPage.facts.averageSpeed',
    value: (_c, d) => d?.averageSpeed,
    text: kmh,
    best: 'max',
  },
  {
    label: 'connectPage.facts.climbing',
    value: (c) => c.elevationGain,
    text: whole('m'),
    best: 'max',
  },
  { label: 'connectPage.facts.averageHr', value: (c) => c.avgHr, text: whole('bpm'), best: 'max' },
  {
    label: 'connectPage.facts.averagePower',
    value: (c) => c.avgPower,
    text: whole('W'),
    best: 'max',
  },
  {
    label: 'connectPage.facts.trainingLoad',
    value: (c) => c.trainingLoad,
    text: whole(''),
    best: 'max',
  },
];

/**
 * The compare table's rows, one cell per card. The best value in a row is
 * marked, every tie with it, and only when at least two cells have a value. A
 * cell with no value has no text and is never best. Elapsed time and the delta
 * to the best join the rows when any card has a pass.
 */
export function compareRows(
  cards: readonly Card[],
  details: Readonly<Record<string, Detail | undefined>>,
  passes: Readonly<Record<string, Pass | undefined>> = {}
): CompareRow[] {
  const finite = (v: number | null | undefined): v is number =>
    typeof v === 'number' && Number.isFinite(v);
  const build = (
    label: ParseKeys,
    values: (number | null | undefined)[],
    text: Spec['text'],
    best: Spec['best']
  ) => {
    const present = values.filter(finite);
    const target =
      best === null || present.length < 2
        ? null
        : best === 'max'
          ? Math.max(...present)
          : Math.min(...present);
    return {
      label,
      cells: values.map((v) => ({
        text: finite(v) ? text(v) : null,
        best: target !== null && finite(v) && v === target,
      })),
    };
  };
  const rows = SPECS.map((spec) =>
    build(
      spec.label,
      cards.map((c) => spec.value(c, details[c.id], passes[c.id])),
      spec.text,
      spec.best
    )
  );
  const elapsed = cards.map((c) => passes[c.id]?.elapsed);
  if (elapsed.some(finite)) {
    const best = Math.min(...elapsed.filter(finite));
    rows.push(
      build('connectPage.facts.elapsedTime', elapsed, (v) => (finite(v) ? minutes(v) : null), 'min')
    );
    rows.push(
      build(
        'connectPage.compare.deltaToBest',
        elapsed.map((v) => (finite(v) ? v - best : null)),
        (v) => (finite(v) ? `${v === 0 ? '' : '+'}${minutes(v)}` : null),
        null
      )
    );
  }
  return rows.filter((row) => row.cells.some((cell) => cell.text !== null));
}

/**
 * The address of the compare view for a set of ids, with the elapsed seconds of each when they are
 * passes and the route the set was chosen on when there is one, so the page sits under it.
 */
export function compareHref(
  ids: readonly string[],
  elapsed?: readonly (number | null)[],
  origin?: { route: string }
): string | null {
  const written = writeIds(ids.slice(0, MAX_COMPARED));
  if (written === null) return null;
  const times =
    elapsed && elapsed.some((value) => value != null)
      ? `&elapsed=${elapsed
          .slice(0, MAX_COMPARED)
          .map((value) => (value == null || !Number.isFinite(value) ? '' : String(value)))
          .join(',')}`
      : '';
  const from = origin ? `&from=${encodeURIComponent(`route:${origin.route}`)}` : '';
  return `#/compare?ids=${written}${times}${from}`;
}

/** The elapsed seconds the address gives each of `count` ids, null where none is given. */
export function readElapsed(value: string | null, count: number): (number | null)[] {
  const parts = value ? value.split(',') : [];
  return Array.from({ length: count }, (_, at) => {
    const part = parts[at];
    if (part === undefined || part === '') return null;
    const number = Number(part);
    return Number.isFinite(number) && number >= 0 ? number : null;
  });
}

/** The fields of a stored activity record the compare table reads. */
export type RecordFacts = {
  id: string;
  name: string | null;
  sportType?: string | null;
  distance: number | null;
  movingTime: number | null;
  elevationGain: number | null;
  avgHr: number | null;
  avgPower: number | null;
  trainingLoad: number | null;
};

/** The compare table's card for a stored record; an unnamed activity is called by its id. */
export function cardOfRecord(record: RecordFacts): Card {
  return {
    id: record.id,
    name: record.name?.trim() || record.id,
    ...(record.sportType ? { sportType: record.sportType } : {}),
    distance: record.distance,
    movingTime: record.movingTime,
    elevationGain: record.elevationGain,
    avgHr: record.avgHr,
    avgPower: record.avgPower,
    trainingLoad: record.trainingLoad,
  };
}

/** The grid `compareGrid` resamples the lines onto. */
export const COMPARE_GRID_POINTS = 240;

/** The compared lines of one series on one grid of x values: a line is null where it has no sample. */
export type CompareGrid = {
  xs: number[];
  lines: { id: string; colour: string; values: (number | null)[] }[];
};

/**
 * The compared lines of one series resampled onto one evenly spaced x grid, which runs from the
 * smallest start to the largest end of the compared activities. A line is interpolated between its
 * own finite samples and is null outside its own range and across a gap, so a height and a length
 * mean the same thing against another's.
 */
export function compareGrid(
  lines: readonly (Compared & { data: ChartData })[],
  axis: 'distance' | 'time',
  key: string,
  points = COMPARE_GRID_POINTS
): CompareGrid {
  const own = lines.map((line) => {
    const xs = line.data[axis];
    const values = line.data.series[key] ?? [];
    const segments: [number, number][][] = [];
    let open: [number, number][] | null = null;
    values.forEach((value, at) => {
      const x = xs[at];
      if (!Number.isFinite(value) || x === undefined || !Number.isFinite(x)) {
        open = null;
        return;
      }
      if (!open) {
        open = [];
        segments.push(open);
      }
      open.push([x, value]);
    });
    return { line, segments };
  });
  const samples = own.flatMap((entry) => entry.segments.flat());
  if (samples.length === 0) return { xs: [], lines: [] };
  const low = Math.min(...samples.map(([x]) => x));
  const high = Math.max(...samples.map(([x]) => x));
  const count = high > low ? Math.max(2, points) : 1;
  const xs = Array.from({ length: count }, (_, at) =>
    count === 1 ? low : low + ((high - low) * at) / (count - 1)
  );
  return {
    xs,
    lines: own.map(({ line, segments }) => ({
      id: line.id,
      colour: line.colour,
      values: xs.map((x) => {
        const segment = segments.find((run) => {
          const start = run[0];
          const end = run[run.length - 1];
          return start !== undefined && end !== undefined && x >= start[0] && x <= end[0];
        });
        const after = segment?.findIndex(([at]) => at >= x) ?? -1;
        const to = segment?.[after];
        if (!segment || !to) return null;
        const from = segment[after - 1];
        if (!from || to[0] === x) return to[1];
        return from[1] + ((to[1] - from[1]) * (x - from[0])) / (to[0] - from[0]);
      }),
    })),
  };
}

/** The series the shared chart can draw, in the order its picker lists them. */
export const COMPARE_SERIES = ['velocity', 'heartrate', 'watts', 'cadence', 'altitude'] as const;

/** The first of `COMPARE_SERIES` that some compared activity holds, or null. */
export function firstSeries(
  streams: Readonly<Record<string, ChartData | null | undefined>>
): (typeof COMPARE_SERIES)[number] | null {
  return (
    COMPARE_SERIES.find((key) => Object.values(streams).some((data) => data?.series[key])) ?? null
  );
}

export type CompareAxis = 'distance' | 'time';

/** What the compare chart draws: its x axis and its series, which the address holds. */
export type CompareView = { axis: CompareAxis; series: string | null };

/**
 * The view an address names. A missing or unknown axis is distance, and a series that is missing,
 * unknown or not held by any compared activity is the first of `held` in the picker's order.
 */
export function readCompareView(
  axis: string | null,
  series: string | null,
  held: readonly string[]
): CompareView {
  const first = COMPARE_SERIES.find((key) => held.includes(key)) ?? null;
  const chosen = COMPARE_SERIES.find((key) => key === series && held.includes(key)) ?? first;
  return { axis: axis === 'time' ? 'time' : 'distance', series: chosen };
}

/** The query values a view writes, null where the default needs none, for `withQuery`. */
export function compareViewQuery(view: CompareView): Record<'axis' | 'series', string | null> {
  return { axis: view.axis === 'distance' ? null : view.axis, series: view.series };
}

/** The set with `id` added at the end; unchanged when it is held already or the set is at `max`. */
export function withAdded(ids: readonly string[], id: string, max: number): string[] {
  if (ids.includes(id) || ids.length >= max) return [...ids];
  return [...ids, id];
}

/** The rows the feed pane shows: the first three that any card has a value for. */
export function paneFigures(rows: readonly CompareRow[], limit = 3): CompareRow[] {
  return rows.filter((row) => row.cells.some((cell) => cell.text !== null)).slice(0, limit);
}
