// Comparing two to four sections: the address that names them, the facts of
// each, the figures table with the best of each row marked, and the charts
// drawn on one shared range. The engine computes every figure; this selects and
// lays them out. Pure, so a test drives it without a browser.

import type { ParseKeys } from 'i18next';

import { readIds, writeIds } from './compare';
import { attemptTime, km, localDateTime } from './format';
import type { Detail, Performance } from './sectionDetail';

export const MAX_SECTIONS = 4;

/** The sections an `ids` query value names: no repeats, at most four. */
export const readSectionIds = (value: string | null): string[] =>
  readIds(value).slice(0, MAX_SECTIONS);

/** The address of the sections compare view, or null with fewer than two ids. */
export function sectionCompareHref(ids: readonly string[]): string | null {
  const written = writeIds(ids.slice(0, MAX_SECTIONS));
  return written === null ? null : `#/compare?kind=sections&ids=${written}`;
}

export type SectionFacts = {
  id: string;
  name: string | null;
  /** Metres. */
  distance: number | null;
  visits: number | null;
  /** Seconds of the best same-direction lap. */
  bestForward: number | null;
  /** Seconds of the best reverse lap. */
  bestReverse: number | null;
  /** Unix seconds of the outing that holds the best lap. */
  recordDate: number | null;
};

/** What the comparison shows of one section's detail and performance reads. */
export function sectionFactsOf(
  id: string,
  section:
    | Pick<NonNullable<Detail['section']>, 'name' | 'distanceMeters' | 'visitCount'>
    | null
    | undefined,
  performance: Performance | undefined
): SectionFacts {
  const records = performance?.performances;
  const forward = records?.bestForwardRecord ?? null;
  const reverse = records?.bestReverseRecord ?? null;
  const dates = [forward?.activityDate, reverse?.activityDate].filter(
    (date): date is number => typeof date === 'number'
  );
  return {
    id,
    name: section?.name ?? null,
    distance: section?.distanceMeters ?? null,
    visits: section?.visitCount ?? null,
    bestForward: forward?.bestForwardTime ?? null,
    bestReverse: reverse?.bestReverseTime ?? null,
    recordDate: dates.length ? Math.max(...dates) : null,
  };
}

export type FigureKey = 'distance' | 'visits' | 'bestForward' | 'bestReverse' | 'recordDate';
export type FigureCell = { text: string | null; best: boolean };
export type FigureRow = { key: FigureKey; label: ParseKeys; cells: FigureCell[] };

const finite = (value: number | null | undefined): value is number =>
  typeof value === 'number' && Number.isFinite(value);

const date = (seconds: number) => localDateTime(seconds * 1000);

const SPECS: {
  key: FigureKey;
  label: ParseKeys;
  value: (facts: SectionFacts) => number | null;
  text: (value: number) => string | null;
  best: 'max' | 'min' | null;
}[] = [
  {
    key: 'distance',
    label: 'connectPage.routes.sortDistance',
    value: (f) => f.distance,
    text: km,
    best: null,
  },
  {
    key: 'visits',
    label: 'connectPage.routes.traversals',
    value: (f) => f.visits,
    text: String,
    best: 'max',
  },
  {
    key: 'bestForward',
    label: 'connectPage.sections.forward',
    value: (f) => f.bestForward,
    text: attemptTime,
    best: 'min',
  },
  {
    key: 'bestReverse',
    label: 'connectPage.sections.reverse',
    value: (f) => f.bestReverse,
    text: attemptTime,
    best: 'min',
  },
  {
    key: 'recordDate',
    label: 'connectPage.routes.records',
    value: (f) => f.recordDate,
    text: date,
    best: null,
  },
];

/**
 * The figures table, one cell per section. The best value of a row is marked,
 * every tie with it, and only when at least two sections have a value. A row
 * no section has a value for is left out.
 */
export function sectionFigureRows(sections: readonly SectionFacts[]): FigureRow[] {
  return SPECS.flatMap((spec) => {
    const values = sections.map(spec.value);
    const present = values.filter(finite);
    if (present.length === 0) return [];
    const target =
      spec.best === null || present.length < 2
        ? null
        : spec.best === 'max'
          ? Math.max(...present)
          : Math.min(...present);
    return [
      {
        key: spec.key,
        label: spec.label,
        cells: values.map((value) => ({
          text: finite(value) ? spec.text(value) : null,
          best: target !== null && value === target,
        })),
      },
    ];
  });
}

/** One outing's lap on a section: its date in unix seconds and its speed in metres per second. */
export type SectionPoint = { date: number; speed: number };

/** The points a section's chart draws: those with a finite date and speed, oldest first. */
export const sectionChartPoints = (points: readonly SectionPoint[]): SectionPoint[] =>
  points.filter((p) => finite(p.date) && finite(p.speed)).sort((a, b) => a.date - b.date);
