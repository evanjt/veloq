/**
 * Which figures the activity stat list draws as rows, and which follow them.
 *
 * Rows are ordered by use: load and intensity, then average power, heart rate or
 * cadence, then the rest. A figure whose stream a shown lane already prints in its
 * title is left out, and energy and conditions always follow the rows.
 */

import type { StatDetail } from '../components/stats/types';

/** The most rows the list leads with. */
const MAX_STAT_ROWS = 4;

type StatKind = NonNullable<StatDetail['kind']>;
type StatStream = NonNullable<StatDetail['stream']>;

/** Figures that follow the rows whatever room the rows have. */
const LOW_USE: ReadonlySet<StatKind> = new Set<StatKind>(['energy', 'conditions']);

const USE_ORDER: readonly StatKind[] = [
  'load',
  'power',
  'heartrate',
  'cadence',
  'speed',
  'newGround',
  'energy',
  'conditions',
];

function rank(stat: StatDetail): number {
  const at = stat.kind ? USE_ORDER.indexOf(stat.kind) : -1;
  return at === -1 ? USE_ORDER.length : at;
}

export function statListLayout(
  stats: readonly StatDetail[],
  shownLanes: readonly StatStream[]
): { rows: StatDetail[]; more: StatDetail[] } {
  const ordered = stats
    .filter((stat) => !(stat.stream && shownLanes.includes(stat.stream)))
    .map((stat, index) => ({ stat, index }))
    .sort((a, b) => rank(a.stat) - rank(b.stat) || a.index - b.index)
    .map(({ stat }) => stat);
  const lead = ordered.filter((stat) => !(stat.kind && LOW_USE.has(stat.kind)));
  const rows = lead.slice(0, MAX_STAT_ROWS);
  const more = [
    ...lead.slice(MAX_STAT_ROWS),
    ...ordered.filter((s) => s.kind && LOW_USE.has(s.kind)),
  ];
  return { rows, more };
}
