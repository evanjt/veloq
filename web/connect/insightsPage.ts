// What the insights page decides before it draws: the window of planned events
// the page asks for and the next workout among them. Pure, so a test drives it
// without a browser.

import type { Insight, InsightCategory } from '@/features/insights/types';

import { periodQuery, preset, type PresetId } from './period';
import { write, type Route } from './router';
import { recentlyRiddenRoute, recentRecordsRoute } from './sectionsList';
import type { Methods } from './schema';

/** The shared preset each of the phone's fitness windows names. */
const SPAN_PRESETS: Record<string, PresetId> = {
  '7d': 'last7Days',
  '1m': 'last30Days',
  '3m': 'last90Days',
  '6m': 'last6Months',
  '1y': 'last12Months',
};

type ReadEvent = Methods['insights.plannedEvents']['result']['events'][number];
/** A source's planned event, which carries the numeric id the calendar's address names. */
export type PlannedEvent = ReadEvent & { id: number };

/** The source's events among those read; the athlete's own lines are left out here. */
export function sourceEvents(events: readonly ReadEvent[]): PlannedEvent[] {
  return events.filter(
    (event): event is PlannedEvent => event.owner === 'source' && event.id !== null
  );
}

const pad = (n: number) => String(n).padStart(2, '0');

/** A local calendar day as `YYYY-MM-DD`. */
export function localDay(date: Date): string {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** Wall-clock seconds of a local midnight, which is what the phone's calendar read takes. */
function wallSeconds(year: number, month: number, day: number): number {
  return Date.UTC(year, month, day) / 1000;
}

/**
 * The ask for the coming `days` days: from the start of today to the last
 * second of the final day, inclusive, in wall-clock seconds.
 */
export function plannedWindow(
  now: Date,
  days: number
): Methods['insights.plannedEvents']['params'] {
  const y = now.getFullYear();
  const m = now.getMonth();
  const d = now.getDate();
  return {
    oldestTs: wallSeconds(y, m, d),
    newestTs: wallSeconds(y, m, d + days) - 1,
  };
}

/** The first planned workout among the events, which the phone sends oldest first. */
export function nextWorkout(events: readonly PlannedEvent[]): PlannedEvent | null {
  return events.find((event) => event.category === 'workout') ?? null;
}

/** Whether a card has a series long enough to draw. */
export function hasHistory(insight: Insight): boolean {
  const history = insight.supportingData?.history;
  return !!history && 'series' in history && history.series.some((s) => s.points.length > 1);
}

/** Phone paths that name one thing, and the Connect page that holds it. */
const TARGET_PAGES = new Set(['section', 'route']);

/**
 * The Connect address a card's phone target opens, or null for a target with no
 * page here. A fitness window becomes the preset of the same span; the phone's chart and day choices have no address on this page.
 */
export function insightHref(target: string | undefined): string | null {
  if (!target) return null;
  const [path = '', search = ''] = target.split('?', 2);
  const parts = path.split('/');
  if (parts[0] !== '') return null;
  const page = parts[1] ?? '';
  const params = new URLSearchParams(search);
  if (TARGET_PAGES.has(page) && parts.length === 3 && parts[2]) {
    return write({ screen: page, id: decodeURIComponent(parts[2]), query: [] });
  }
  if (page === 'insights' && params.get('tab') === 'strength') {
    return write({ screen: 'strength', id: null, query: [] });
  }
  if (page === 'fitness' && parts.length === 2) {
    const id = SPAN_PRESETS[params.get('range') ?? ''];
    return write({ screen: 'fitness', id: null, query: id ? periodQuery(preset(id)) : [] });
  }
  return null;
}

/** The page a card's "See all" opens, by the card's category; a category with no list has none. */
export function seeAllRoute(category: InsightCategory): Route | null {
  if (category === 'section_pr') return recentRecordsRoute();
  if (category === 'section_trend') return recentlyRiddenRoute();
  return null;
}
