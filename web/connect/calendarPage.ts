// What the calendar page decides before it draws: the days of a month's grid, the window of
// plan a month still owes a fetch for, how much of a crowded day a cell shows, where the keys
// move the focused day, and the address that holds the month, the sport filter and the open item.
// Every figure the page prints comes from `calendar.screen`; nothing here sums or compares.
// Pure, so a test drives it without a browser.

import { queryValue, type Route } from './router';
import type { Methods } from './schema';
import { csvField, formulaSafe } from './ui/tableCsv';

type ScreenRead = Methods['calendar.screen']['result'];
type ReadDay = ScreenRead['days'][number];
type ReadEvent = ReadDay['events'][number];
/** A source's calendar event, which carries the numeric id the page's address names. */
export type PlannedEvent = ReadEvent & { id: number };
/** One of the athlete's own week-plan lines as the read answers it, with the line in full. */
export type OwnLine = ReadEvent & { line: NonNullable<ReadEvent['line']> };
export type CalendarDay = Omit<ReadDay, 'events'> & { events: PlannedEvent[]; lines: OwnLine[] };
export type CalendarScreen = Omit<ScreenRead, 'days'> & { days: CalendarDay[] };
export type CalendarWeek = CalendarScreen['weeks'][number];
export type CalendarActivity = CalendarDay['activities'][number];

const isSourceEvent = (event: ReadEvent): event is PlannedEvent =>
  event.owner === 'source' && event.id !== null;

const isOwnLine = (event: ReadEvent): event is OwnLine =>
  event.owner === 'athlete' && event.line !== null;

/**
 * The read as the page draws it: each day's events from the source's plan, which carry a numeric
 * id, and its lines from the athlete's own plan, which are keyed by their text key.
 */
export function sourcePlan(screen: ScreenRead): CalendarScreen {
  return {
    ...screen,
    days: screen.days.map((day) => ({
      ...day,
      events: day.events.filter(isSourceEvent),
      lines: day.events.filter(isOwnLine),
    })),
  };
}

/** A calendar month, `month` from 1 for January. */
export type Month = { year: number; month: number };

/** An inclusive window of local days, `YYYY-MM-DD`. */
export type DaySpan = { oldest: string; newest: string };

/** The days a month's grid holds: six whole weeks. */
const GRID_DAYS = 42;

/** The items a day's cell lists before it ends in a count of the rest. */
export const CELL_ROOM = 3;

const pad = (n: number, width = 2) => String(n).padStart(width, '0');

/** A UTC date as `YYYY-MM-DD`; days are counted in UTC so no zone shift moves one. */
const isoOf = (date: Date) =>
  `${pad(date.getUTCFullYear(), 4)}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`;

const dateOf = (day: string) => new Date(`${day}T00:00:00Z`);

/** The day `count` days after `day`, or before it for a negative count. */
export function addDays(day: string, count: number): string {
  const date = dateOf(day);
  date.setUTCDate(date.getUTCDate() + count);
  return isoOf(date);
}

/** The weekday of a day, 1 for Monday to 7 for Sunday. */
export function isoWeekday(day: string): number {
  return ((dateOf(day).getUTCDay() + 6) % 7) + 1;
}

/** A month as its address part, `YYYY-MM`. */
export function monthText(month: Month): string {
  return `${pad(month.year, 4)}-${pad(month.month)}`;
}

/** A `YYYY-MM` address part as a month, or null for anything else. */
function parseMonth(text: string | null): Month | null {
  const match = /^(\d{4})-(\d{2})$/.exec(text ?? '');
  if (!match) return null;
  const month = Number(match[2]);
  return month >= 1 && month <= 12 ? { year: Number(match[1]), month } : null;
}

/** A `YYYY` address part as a year, or null for anything else. */
function parseYear(text: string | null): number | null {
  return /^\d{4}$/.test(text ?? '') ? Number(text) : null;
}

/** The month a day falls in. */
export function monthOf(day: string): Month {
  return { year: Number(day.slice(0, 4)), month: Number(day.slice(5, 7)) };
}

/** The month `count` months after `month`. */
export function addMonths(month: Month, count: number): Month {
  const index = month.year * 12 + (month.month - 1) + count;
  return { year: Math.floor(index / 12), month: (index % 12) + 1 };
}

/** The first day of a month. */
export function firstOfMonth(month: Month): string {
  return `${monthText(month)}-01`;
}

/** The days of a month's grid: 42, from the `firstWeekday` on or before the month's first day. */
export function gridDays(month: Month, firstWeekday: number): string[] {
  const first = firstOfMonth(month);
  const back = (isoWeekday(first) - firstWeekday + 7) % 7;
  const start = addDays(first, -back);
  return Array.from({ length: GRID_DAYS }, (_, at) => addDays(start, at));
}

/** The first and last day of a month's grid, which is the window the page reads. */
export function gridSpan(month: Month, firstWeekday: number): DaySpan {
  const days = gridDays(month, firstWeekday);
  return { oldest: days[0] as string, newest: days[days.length - 1] as string };
}

const covers = (outer: DaySpan, inner: DaySpan) =>
  outer.oldest <= inner.oldest && outer.newest >= inner.newest;

/**
 * The window the page asks `calendar.fetchWindow` for before it trusts an empty plan: none when
 * the library has no source that serves a plan, none when the stored planned window or a fetch
 * this visit already made covers the grid, else the whole grid. The stored window is the span of
 * days the engine read whole, which a fetch of days apart from it leaves short, and the fetches
 * already made are what keep the page from asking twice.
 */
export function owedFetch(
  grid: DaySpan,
  stored: DaySpan | null,
  fetched: readonly DaySpan[],
  planSource: boolean
): DaySpan | null {
  if (!planSource) return null;
  if (stored && covers(stored, grid)) return null;
  if (fetched.some((span) => covers(span, grid))) return null;
  return grid;
}

/**
 * What a cell with room for `room` items lists: every item when they fit, else one fewer than the
 * room and a count of the rest, which takes the last line.
 */
export function overflow<T>(items: readonly T[], room: number): { shown: T[]; more: number } {
  if (items.length <= room) return { shown: [...items], more: 0 };
  const shown = items.slice(0, Math.max(0, room - 1));
  return { shown, more: items.length - shown.length };
}

/** The grid as its six weeks, each the seven days of one row. */
export function gridWeeks(days: readonly string[]): string[][] {
  const weeks: string[][] = [];
  for (let at = 0; at < days.length; at += 7) weeks.push(days.slice(at, at + 7));
  return weeks;
}

/** The read's week a row of the grid is, matched on its first day; none when the read cut the weeks elsewhere. */
export function weekOfRow(
  weeks: readonly CalendarWeek[],
  row: readonly string[]
): CalendarWeek | null {
  return weeks.find((week) => week.start === row[0] && week.end === row[row.length - 1]) ?? null;
}

/**
 * What is open in the side panel: an activity, a source's planned event, one of the athlete's own
 * lines by its key, or a whole day.
 */
export type Selected =
  | { kind: 'activity'; id: string }
  | { kind: 'event'; id: number }
  | { kind: 'line'; key: string }
  | { kind: 'day'; day: string };

/** What the calendar's address holds. A null month is the month of today. */
export type CalendarAddress = {
  month: Month | null;
  /** The year the Year view shows; null is not the Year view. */
  year: number | null;
  /** The Monday of the week the Week view shows; null is not the Week view. */
  week: string | null;
  /** The sport types the cells list; none lists every one. */
  sports: string[];
  selected: Selected | null;
};

/** An open item as its query value. */
function selectedText(selected: Selected): string {
  if (selected.kind === 'day') return `day:${selected.day}`;
  if (selected.kind === 'line') return `line:${selected.key}`;
  return `${selected.kind}:${selected.id}`;
}

/** A query value as an open item, or null for one that names none. */
function parseSelected(text: string | null): Selected | null {
  if (!text) return null;
  const at = text.indexOf(':');
  const kind = text.slice(0, at);
  const rest = text.slice(at + 1);
  if (at < 0 || rest === '') return null;
  if (kind === 'activity') return { kind, id: rest };
  if (kind === 'line') return { kind, key: rest };
  if (kind === 'event') {
    const id = Number(rest);
    return /^\d+$/.test(rest) && Number.isSafeInteger(id) ? { kind, id } : null;
  }
  if (kind === 'day') return /^\d{4}-\d{2}-\d{2}$/.test(rest) ? { kind, day: rest } : null;
  return null;
}

/** The address as a route: the month as the path's id, the sports and the open item as its query. */
export function calendarRoute(address: CalendarAddress): Route {
  const query: [string, string][] = [];
  if (address.sports.length > 0) query.push(['sport', address.sports.join(',')]);
  if (address.selected) query.push(['item', selectedText(address.selected)]);
  return {
    screen: 'calendar',
    id:
      address.week !== null
        ? isoWeekText(address.week)
        : address.year !== null
          ? pad(address.year, 4)
          : address.month
            ? monthText(address.month)
            : null,
    query,
  };
}

/** The address a route holds; anything malformed reads as its default. */
export function readCalendarRoute(route: Route): CalendarAddress {
  return {
    month: parseMonth(route.id),
    year: parseYear(route.id),
    week: parseIsoWeek(route.id),
    sports: (queryValue(route, 'sport') ?? '').split(',').filter((sport) => sport !== ''),
    selected: parseSelected(queryValue(route, 'item')),
  };
}

/** The views the switch offers. */
export type CalendarView = 'month' | 'week' | 'year';

/** The view an address shows. */
export function viewOf(address: CalendarAddress): CalendarView {
  return address.week !== null ? 'week' : address.year !== null ? 'year' : 'month';
}

/** The Monday of the week a day falls in. */
export function mondayOf(day: string): string {
  return addDays(day, 1 - isoWeekday(day));
}

/** The seven days of the week that starts on `monday`. */
export function weekDays(monday: string): string[] {
  return Array.from({ length: 7 }, (_, at) => addDays(monday, at));
}

/** The ISO year and week number a day falls in: weeks start on Monday, week 1 holds the year's first Thursday. */
function isoWeekOf(day: string): { year: number; week: number } {
  const thursday = addDays(mondayOf(day), 3);
  const year = Number(thursday.slice(0, 4));
  const first = `${pad(year, 4)}-01-01`;
  return {
    year,
    week: Math.floor((dateOf(thursday).getTime() - dateOf(first).getTime()) / 604_800_000) + 1,
  };
}

/** The address part of a day's ISO week, `YYYY-Www`. */
export function isoWeekText(day: string): string {
  const { year, week } = isoWeekOf(day);
  return `${pad(year, 4)}-W${pad(week)}`;
}

/** An address part `YYYY-Www` as the Monday of that week, or null for anything else or a week the year lacks. */
export function parseIsoWeek(text: string | null): string | null {
  const match = /^(\d{4})-W(\d{2})$/.exec(text ?? '');
  if (!match) return null;
  const year = Number(match[1]);
  const week = Number(match[2]);
  // Week 1 holds 4 January.
  const monday = addDays(mondayOf(`${pad(year, 4)}-01-04`), (week - 1) * 7);
  return week >= 1 && isoWeekText(monday) === text ? monday : null;
}

/** The ask for one week's seven days, at the days grain. */
export function weekAsk(
  monday: string,
  nowWallSeconds: number
): Methods['calendar.screen']['params'] {
  return { oldest: monday, newest: addDays(monday, 6), nowWallSeconds, grain: 'days' };
}

/** The window of a week's read. */
export function weekSpan(monday: string): DaySpan {
  return { oldest: monday, newest: addDays(monday, 6) };
}

/** The read's week that holds a Monday, or none when the read cut its weeks elsewhere. */
export function weekHolding(weeks: readonly CalendarWeek[], monday: string): CalendarWeek | null {
  return weeks.find((week) => week.start <= monday && monday <= week.end) ?? null;
}

/** Where a key moves the focused day of the Week view: a day across, a week with Page Up and Page Down. */
export function weekFocusMove(day: string, key: string): string | null {
  if (key === 'ArrowLeft') return addDays(day, -1);
  if (key === 'ArrowRight') return addDays(day, 1);
  if (key === 'PageUp') return addDays(day, -7);
  if (key === 'PageDown') return addDays(day, 7);
  return null;
}

/** One block of a step bar as drawn: its share of the plan's seconds, its zone, and whether it is a rest. */
export type StepShare = { share: number; zone: number | null; rest: boolean };

/**
 * The blocks of a step bar with each one's share of the plan's seconds. A rest has no zone, so it
 * is told apart by its flag and not by colour. Nothing for a plan with no seconds.
 */
export function stepBarShares(
  blocks: readonly { seconds: number; zone: number | null; rest: boolean }[]
): StepShare[] {
  const total = blocks.reduce((sum, block) => sum + Math.max(0, block.seconds), 0);
  if (total <= 0) return [];
  return blocks.map((block) => ({
    share: Math.max(0, block.seconds) / total,
    zone: block.rest ? null : block.zone,
    rest: block.rest,
  }));
}

/**
 * The address of another view, keeping the sport filter. Year opens on the year of the month or
 * week shown (or of `today` when none is named); Month opens on the month of `today` when the year
 * shown is its year, else on that year's January, and from a week on the month of the week;
 * Week opens on the week of `today` when it is inside the month or year shown, else on the first
 * week of it. The open item closes, as it is not in the other view, and the week keeps no month
 * or year, since its address names neither.
 */
export function switchView(
  address: CalendarAddress,
  view: CalendarView,
  today: string
): CalendarAddress {
  const current = viewOf(address);
  if (view === current) return address;
  const todayYear = Number(today.slice(0, 4));
  const closed = { ...address, selected: null };
  if (view === 'year') {
    const year =
      address.week !== null
        ? Number(
            (address.week <= today && today <= addDays(address.week, 6)
              ? today
              : address.week
            ).slice(0, 4)
          )
        : (address.month?.year ?? todayYear);
    return { ...closed, year, week: null };
  }
  if (view === 'week') {
    const inMonth = address.month ? monthText(monthOf(today)) === monthText(address.month) : false;
    const day =
      current === 'year'
        ? todayYear === address.year
          ? today
          : `${pad(address.year ?? todayYear, 4)}-01-01`
        : address.month === null || inMonth
          ? today
          : firstOfMonth(address.month);
    return { ...closed, week: mondayOf(day), month: null, year: null };
  }
  if (address.week !== null) {
    const holdsToday = address.week <= today && today <= addDays(address.week, 6);
    return { ...closed, week: null, year: null, month: monthOf(holdsToday ? today : address.week) };
  }
  const year = address.year ?? todayYear;
  const inYear = todayYear === year;
  return {
    ...closed,
    year: null,
    month: { year, month: inYear ? Number(today.slice(5, 7)) : 1 },
  };
}

/** The days a key moves the focused day by: a day across, a week up or down. */
const DAY_STEPS: Record<string, number> = {
  ArrowLeft: -1,
  ArrowRight: 1,
  ArrowUp: -7,
  ArrowDown: 7,
};

/** The months Page Up and Page Down move the focused day by. */
const MONTH_STEPS: Record<string, number> = { PageUp: -1, PageDown: 1 };

const daysIn = (month: Month) => new Date(Date.UTC(month.year, month.month, 0)).getUTCDate();

/**
 * Where a key moves the focused day: the arrows by a day or a week, Page Up and Page Down by a
 * month to the same date, held to the last day of a shorter month. Null for any other key.
 */
export function focusMove(day: string, key: string): string | null {
  const step = DAY_STEPS[key];
  if (step !== undefined) return addDays(day, step);
  const months = MONTH_STEPS[key];
  if (months === undefined) return null;
  const month = addMonths(monthOf(day), months);
  const date = Math.min(Number(day.slice(8, 10)), daysIn(month));
  return `${monthText(month)}-${pad(date)}`;
}

/** The sport types a day lists, the activities' and the planned events' together. */
export function sportsOf(days: readonly CalendarDay[]): string[] {
  const seen = new Set<string>();
  for (const day of days) {
    for (const activity of day.activities) seen.add(activity.sportType);
    for (const event of day.events) seen.add(event.sport);
    for (const line of day.lines) seen.add(line.sport);
  }
  return [...seen].sort();
}

/** One thing a day's cell lists; a pair is a planned event with the activity that answered it. */
export type DayItem =
  | { kind: 'activity'; activity: CalendarActivity }
  | { kind: 'event'; event: PlannedEvent }
  | { kind: 'line'; line: OwnLine }
  | { kind: 'pair'; event: PlannedEvent; activity: CalendarActivity };

/** The activity that answered each planned event, by event id, among the days read. */
export function pairIndex(days: readonly CalendarDay[]): Map<number, CalendarActivity> {
  const byId = new Map<string, CalendarActivity>();
  const answered = new Map<number, CalendarActivity>();
  for (const day of days) {
    for (const activity of day.activities) {
      byId.set(activity.id, activity);
      if (activity.plannedEventId !== null) answered.set(activity.plannedEventId, activity);
    }
  }
  for (const day of days) {
    for (const event of day.events) {
      const named = event.pairedActivityId === null ? undefined : byId.get(event.pairedActivityId);
      if (named) answered.set(event.id, named);
    }
  }
  return answered;
}

/** What a planned event says of itself: answered, passed unanswered, or still to come. */
export type PlanState = 'paired' | 'unpaired' | 'planned';

/**
 * A planned workout or race is paired when the source names an activity for it, whether or not the
 * library holds that activity; unpaired when its day has passed with none; planned otherwise. Any
 * other category is none of these.
 */
export function planState(
  event: PlannedEvent,
  today: string,
  pairs: ReadonlyMap<number, CalendarActivity>
): PlanState | null {
  if (event.category !== 'workout' && event.category !== 'race') return null;
  if (event.pairedActivityId !== null || pairs.has(event.id)) return 'paired';
  return event.day < today ? 'unpaired' : 'planned';
}

/**
 * What a day lists under the sport filter: each activity in the order sent, a paired event in the
 * place of its activity, then the planned events that stand alone. A pair is kept by its activity's
 * sport, since that is what was done.
 */
export function dayItems(
  day: CalendarDay,
  sports: readonly string[],
  pairs: ReadonlyMap<number, CalendarActivity> = new Map()
): DayItem[] {
  const kept = (sport: string) => sports.length === 0 || sports.includes(sport);
  const pairedHere = new Map<string, PlannedEvent>();
  const standing: PlannedEvent[] = [];
  for (const event of day.events) {
    const activity = pairs.get(event.id);
    if (activity && day.activities.some((each) => each.id === activity.id)) {
      pairedHere.set(activity.id, event);
    } else if (kept(event.sport)) {
      standing.push(event);
    }
  }
  return [
    ...day.activities
      .filter((activity) => kept(activity.sportType))
      .map((activity): DayItem => {
        const event = pairedHere.get(activity.id);
        return event ? { kind: 'pair', event, activity } : { kind: 'activity', activity };
      }),
    ...standing.map((event): DayItem => ({ kind: 'event', event })),
    ...day.lines
      .filter((line) => kept(line.sport))
      .map((line): DayItem => ({ kind: 'line', line })),
  ];
}

/** An item as what the address calls it when it is open; a pair opens as its planned event. */
export function itemSelected(item: DayItem): Selected {
  if (item.kind === 'line') return { kind: 'line', key: item.line.key };
  return item.kind === 'activity'
    ? { kind: 'activity', id: item.activity.id }
    : { kind: 'event', id: item.event.id };
}

/** Whether an item is the one open. */
export function isSelected(item: DayItem, selected: Selected | null): boolean {
  if (!selected) return false;
  if (item.kind === 'line') return selected.kind === 'line' && selected.key === item.line.key;
  if (item.kind === 'pair') {
    return (
      (selected.kind === 'event' && selected.id === item.event.id) ||
      (selected.kind === 'activity' && selected.id === item.activity.id)
    );
  }
  return item.kind === 'activity'
    ? selected.kind === 'activity' && selected.id === item.activity.id
    : selected.kind === 'event' && selected.id === item.event.id;
}

/** One figure planned and done, side by side; the difference is done less planned, where both exist. */
export type PairRow = {
  key: 'time' | 'distance' | 'load';
  planned: number | null;
  done: number | null;
  difference: number | null;
};

/** The planned and done figures of a paired event, as the read gives them. */
export function pairRows(event: PlannedEvent, activity: CalendarActivity): PairRow[] {
  const row = (key: PairRow['key'], planned: number | null, done: number | null): PairRow => ({
    key,
    planned,
    done,
    difference: planned === null || done === null ? null : done - planned,
  });
  return [
    row('time', event.movingTime, activity.movingTime),
    row('distance', event.distance, activity.distance),
    row('load', event.trainingLoad, activity.trainingLoad),
  ];
}

/** A week's planned time and load as the read gives them; none for a week with nothing planned. */
export function weekPlanned(week: CalendarWeek): { time: number; load: number } | null {
  if (week.plannedDuration === 0 && week.plannedLoad === 0) return null;
  return { time: week.plannedDuration, load: week.plannedLoad };
}

/** The day an open item sits on among the days read, or null when none of them holds it. */
export function daySelected(
  days: readonly CalendarDay[],
  selected: Selected | null
): string | null {
  if (!selected) return null;
  if (selected.kind === 'day') return selected.day;
  for (const day of days) {
    const held =
      selected.kind === 'activity'
        ? day.activities.some((activity) => activity.id === selected.id)
        : selected.kind === 'line'
          ? day.lines.some((line) => line.key === selected.key)
          : day.events.some((event) => event.id === selected.id);
    if (held) return day.date;
  }
  return null;
}

/** The calendar's address with one planned event open, in the month of its day. */
export function eventRoute(event: { id: number; day: string }): Route {
  return calendarRoute({
    month: monthOf(event.day),
    year: null,
    week: null,
    sports: [],
    selected: { kind: 'event', id: event.id },
  });
}

/** The ask for a month's grid, at the days grain. */
export function screenAsk(
  grid: DaySpan,
  nowWallSeconds: number
): Methods['calendar.screen']['params'] {
  return { oldest: grid.oldest, newest: grid.newest, nowWallSeconds, grain: 'days' };
}

/** The words and formatters the CSV is written in, so the file reads as the page does. */
export type CsvWords = {
  header: {
    day: string;
    kind: string;
    owner: string;
    name: string;
    sport: string;
    time: string;
    distance: string;
    load: string;
  };
  done: string;
  planned: string;
  /** Who owns a planned row: the athlete's own line, or the source's event. */
  owners: { athlete: string; source: string };
  day: (day: string) => string;
  sport: (sport: string) => string;
  time: (seconds: number) => string;
  distance: (metres: number) => string;
};

/**
 * The days on view as CSV: one line for each activity and each planned event the cells list,
 * day by day, under the sport filter. Each line carries its own figures; no line is a total.
 */
export function calendarCsv(
  days: readonly CalendarDay[],
  sports: readonly string[],
  words: CsvWords
): string {
  const figure = (value: number | null, write: (value: number) => string) =>
    value === null ? '' : write(value);
  const load = (value: number | null) => (value === null ? '' : String(Math.round(value)));
  const { header } = words;
  const lines = [
    [
      header.day,
      header.kind,
      header.owner,
      header.name,
      header.sport,
      header.time,
      header.distance,
      header.load,
    ],
  ];
  for (const day of days) {
    for (const item of dayItems(day, sports)) {
      lines.push(
        item.kind === 'activity'
          ? [
              words.day(day.date),
              words.done,
              '',
              formulaSafe(item.activity.name),
              words.sport(item.activity.sportType),
              words.time(item.activity.movingTime),
              words.distance(item.activity.distance),
              load(item.activity.trainingLoad),
            ]
          : (() => {
              const event = item.kind === 'line' ? item.line : item.event;
              return [
                words.day(day.date),
                words.planned,
                item.kind === 'line' ? words.owners.athlete : words.owners.source,
                formulaSafe(event.name),
                words.sport(event.sport),
                figure(event.movingTime, words.time),
                figure(event.distance, words.distance),
                load(event.trainingLoad),
              ];
            })()
      );
    }
  }
  return lines.map((line) => `${line.map(csvField).join(',')}\r\n`).join('');
}

/** A note a month earns above its grid; `empty` stands for both of the others at once. */
export type MonthNote = 'empty' | 'nothingPlanned' | 'noActivities';

/**
 * The notes for the days of a month under the sport filter. Days of the grid that belong to a
 * neighbouring month do not count. While the month's plan is still being fetched or failed,
 * nothing planned is not known, so only the activities can earn a note.
 */
export function monthNotes(
  days: readonly CalendarDay[],
  month: Month,
  sports: readonly string[],
  planSettled = true,
  pairs: ReadonlyMap<number, CalendarActivity> = new Map()
): MonthNote[] {
  const key = monthText(month);
  const items = days
    .filter((day) => monthText(monthOf(day.date)) === key)
    .flatMap((day) => dayItems(day, sports, pairs));
  const done = items.some((item) => item.kind === 'activity' || item.kind === 'pair');
  const planned = items.some((item) => item.kind !== 'activity');
  if (!planSettled) return done ? [] : ['noActivities'];
  if (!done && !planned) return ['empty'];
  if (!done) return ['noActivities'];
  if (!planned) return ['nothingPlanned'];
  return [];
}

/** The window of a year's read: its first and last day. */
export function yearSpan(year: number): DaySpan {
  return { oldest: `${pad(year, 4)}-01-01`, newest: `${pad(year, 4)}-12-31` };
}

/** The ask for a year, at the weeks grain. */
export function yearScreenAsk(
  year: number,
  nowWallSeconds: number
): Methods['calendar.screen']['params'] {
  return { ...yearSpan(year), nowWallSeconds, grain: 'weeks' };
}

/** The planned event kinds the Year view marks by name. */
const MARKED_CATEGORIES: readonly PlannedEvent['category'][] = ['race', 'target', 'season'];

export type YearMarker = {
  id: number;
  name: string;
  day: string;
  category: PlannedEvent['category'];
};

/** One week of the Year view, as the read sent it. */
export type YearWeek = {
  start: string;
  end: string;
  /** Load done, as the read's week totals give it. */
  done: number;
  /** Load planned, or null for a week with none. */
  planned: number | null;
  markers: YearMarker[];
};

/** A planned day's projected fitness, as the source gives it. */
export type YearProjection = { day: string; fitness: number };

/**
 * What the Year view draws: a bar for each week the read sent, the markers of the races, targets
 * and season starts in the week that holds each, and the source's projected fitness of each
 * planned day that carries one. An event outside the weeks sent draws nothing.
 */
export function yearView(screen: CalendarScreen): {
  weeks: YearWeek[];
  projection: YearProjection[];
} {
  const weeks: YearWeek[] = screen.weeks.map((week) => ({
    start: week.start,
    end: week.end,
    done: week.comparison.currentStats.totalTss,
    planned: week.plannedLoad > 0 ? week.plannedLoad : null,
    markers: [],
  }));
  const byDay = new Map<string, number>();
  for (const day of screen.days) {
    for (const event of day.events) {
      if (MARKED_CATEGORIES.includes(event.category)) {
        const held = weeks.find((week) => week.start <= event.day && event.day <= week.end);
        held?.markers.push({
          id: event.id,
          name: event.name,
          day: event.day,
          category: event.category,
        });
      }
      if (event.fitness !== null && weeks.some((w) => w.start <= event.day && event.day <= w.end)) {
        byDay.set(event.day, event.fitness);
      }
    }
  }
  const projection = [...byDay]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([day, fitness]) => ({ day, fitness }));
  return { weeks, projection };
}

/** Where a key moves the focused week of the Year view: a week back or on. Null for any other key. */
export function yearWeekMove(weekStart: string, key: string): string | null {
  if (key === 'ArrowLeft' || key === 'ArrowUp') return addDays(weekStart, -7);
  if (key === 'ArrowRight' || key === 'ArrowDown') return addDays(weekStart, 7);
  return null;
}

/** The years Page Up and Page Down move the Year view by. */
export function yearStep(key: string): number | null {
  if (key === 'PageUp') return -1;
  if (key === 'PageDown') return 1;
  return null;
}

/** One of the athlete's lines, dated or not, by its key among the weeks and days read. */
export type WeekLine = NonNullable<ReadEvent['line']>;

/** The line a key names among the read's days and the undated lines of its weeks, or null. */
export function lineOf(screen: CalendarScreen, key: string): WeekLine | null {
  for (const day of screen.days) {
    const found = day.lines.find((line) => line.key === key);
    if (found) return found.line;
  }
  for (const week of screen.weeks) {
    const found = week.undated.find((line) => line.id === key);
    if (found) return found;
  }
  return null;
}

/** The fields a line is named from, which a line the athlete reads and a fill offer both hold. */
export type LineNameFields = { text: string; sport: string; savedWorkoutName?: string | null };

/**
 * What a line says of itself in a list: its text, else its saved workout's name, else its sport in
 * the athlete's words. `sportName` is the page's own name for a sport code, so no line falls back
 * to the raw code the engine stores.
 */
export function lineName(line: LineNameFields, sportName: (sport: string) => string): string {
  return line.text || line.savedWorkoutName || sportName(line.sport);
}
