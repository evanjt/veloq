// The calendar page: a month of days, each listing what was done and what is planned, a column of
// the read's week totals, and a side panel for the item or day opened. Everything it prints comes
// from `calendar.screen`; the month, the sport filter and the open item live in the address.

import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';

import {
  addMonths,
  CELL_ROOM,
  calendarCsv,
  calendarRoute,
  dayItems,
  daySelected,
  firstOfMonth,
  focusMove,
  gridDays,
  gridWeeks,
  isSelected,
  itemSelected,
  monthNotes,
  monthOf,
  monthText,
  overflow,
  pairIndex,
  readCalendarRoute,
  sportsOf,
  switchView,
  viewOf,
  weekOfRow,
  weekPlanned,
  type CalendarActivity,
  type CalendarAddress,
  type CalendarDay,
  type CalendarScreen,
  type CalendarWeek,
  type Month,
  type Selected,
} from '../calendarPage';
import { useCalendar, type CalendarRead } from '../calendarReads';
import { saveText } from '../download';
import { totalClock, dayTextOf, km, monthTitleOf, weekdayOf } from '../format';
import { localDay } from '../insightsPage';
import { useSportName } from '../names';

import { go, inField, replaceRoute } from '../router';
import { registerShortcuts, useSingleKeyShortcuts } from '../shortcuts';
import { ReadNotice } from '../shell/StatePanes';

import {
  Alert,
  Button,
  Chip,
  ChipGroup,
  IconButton,
  PageHeader,
  Skeleton,
  TitleButton,
} from '../ui';
import { tableFileName } from '../ui/tableCsv';
import { activityHref, ItemText, itemKey, SidePanel } from './CalendarPanel';
import { CalendarViewSwitch } from './CalendarViewSwitch';
import { CalendarWeekPage } from './CalendarWeek';
import { CalendarYearPage } from './CalendarYear';
import type { PageProps } from './types';

/** The month the page shows: the address's, else the month of the browser's today. */
function monthShown(address: CalendarAddress): Month {
  return address.month ?? monthOf(localDay(new Date()));
}

export function CalendarPage(props: PageProps) {
  const view = viewOf(readCalendarRoute(props.route));
  return view === 'week' ? (
    <CalendarWeekPage {...props} />
  ) : view === 'year' ? (
    <CalendarYearPage {...props} />
  ) : (
    <CalendarMonthPage {...props} />
  );
}

function CalendarMonthPage({ route }: PageProps) {
  const address = readCalendarRoute(route);
  const month = monthShown(address);
  const read = useCalendar(month);
  return (
    <CalendarPane
      address={address}
      month={month}
      read={read}
      onAddress={(next, replace) => (replace ? replaceRoute : go)(calendarRoute(next))}
    />
  );
}

/** The day the grid's focus starts on in a month: the open item's, today, else the first. */
function startDay(month: Month, screen: CalendarScreen | undefined, selected: Selected | null) {
  const open = screen ? daySelected(screen.days, selected) : null;
  if (open && monthOf(open).month === month.month) return open;
  const today = screen?.today ?? localDay(new Date());
  const inMonth = monthText(monthOf(today)) === monthText(month);
  return inMonth ? today : firstOfMonth(month);
}

function CalendarPane({
  address,
  month,
  read,
  onAddress,
}: {
  address: CalendarAddress;
  month: Month;
  read: CalendarRead;
  /** Writes the address; `replace` for a move that should not add a history entry. */
  onAddress: (next: CalendarAddress, replace?: boolean) => void;
}) {
  const { t } = useTranslation();
  const sportName = useSportName();
  const [singleKeys] = useSingleKeyShortcuts();
  const screen = read.screen;
  const days = useMemo(() => {
    const listed = new Map((screen?.days ?? []).map((day) => [day.date, day]));
    return gridDays(month, screen?.firstWeekday ?? 1).map((date) => listed.get(date) ?? null);
  }, [screen, month]);
  const held = days.filter((day): day is CalendarDay => day !== null);
  const pairs = useMemo(() => pairIndex(screen?.days ?? []), [screen]);
  const [focus, setFocus] = useState<string>(() => startDay(month, screen, address.selected));
  const grid = useRef<HTMLDivElement>(null);
  // Set when a key moved the focus, so the new cell takes focus once it is drawn.
  const keyed = useRef(false);

  const monthKey = monthText(month);
  const [focusMonth, setFocusMonth] = useState(monthKey);
  if (focusMonth !== monthKey) {
    setFocusMonth(monthKey);
    if (monthText(monthOf(focus)) !== monthKey) setFocus(startDay(month, screen, address.selected));
  }

  const panelOpen = address.selected !== null;
  useEffect(() => {
    if (!keyed.current) return undefined;
    // The shell moves focus to the title when the address changes, after this page's effects; the
    // moved focus is placed on the next frame so it lands on the day. A month still being read has
    // no cell yet, and the focus waits for it.
    const frame = requestAnimationFrame(() => {
      const cell = grid.current?.querySelector<HTMLElement>(`[data-day="${focus}"]`);
      if (!cell) return;
      keyed.current = false;
      cell.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, [focus, screen, panelOpen]);

  const write = (changes: Partial<CalendarAddress>, replace = false) =>
    onAddress({ ...address, ...changes }, replace);

  const moveTo = (day: string) => {
    keyed.current = true;
    setFocus(day);
    const target = monthOf(day);
    if (monthText(target) !== monthKey) write({ month: target }, true);
  };

  const today = screen?.today ?? localDay(new Date());
  const goToday = () => moveTo(today);

  // The keys the page wires, listed in the keyboard sheet while it is on view.
  useEffect(
    () =>
      registerShortcuts([
        { keys: ['←', '→', '↑', '↓'], label: 'connectPage.keys.calendarDay', group: 'page' },
        { keys: ['PgUp', 'PgDn'], label: 'connectPage.keys.calendarMonth', group: 'page' },
        { keys: ['T'], label: 'connectPage.keys.calendarToday', group: 'page' },
        { keys: ['W', 'Y'], label: 'connectPage.keys.calendarView', group: 'page' },
        { keys: ['Enter'], label: 'connectPage.keys.calendarOpen', group: 'page' },
        { keys: ['Esc'], label: 'connectPage.keys.close', group: 'page' },
      ]),
    []
  );

  const toYear = () => write({ year: month.year, selected: null });
  const toWeek = () => onAddress(switchView(address, 'week', today));

  // T anywhere on the page goes to today and Y to the Year view, while the single-key shortcuts are on.
  const goTodayRef = useRef(goToday);
  const toYearRef = useRef(toYear);
  const toWeekRef = useRef(toWeek);
  useEffect(() => {
    goTodayRef.current = goToday;
    toYearRef.current = toYear;
    toWeekRef.current = toWeek;
  });
  useEffect(() => {
    if (!singleKeys) return undefined;
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.ctrlKey || event.metaKey || event.altKey || event.defaultPrevented) return;
      if (inField(event.target as HTMLElement | null)) return;
      const key = event.key.toLowerCase();
      if (key !== 't' && key !== 'y' && key !== 'w') return;
      event.preventDefault();
      if (key === 't') goTodayRef.current();
      else if (key === 'w') toWeekRef.current();
      else toYearRef.current();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [singleKeys]);

  const open = (selected: Selected | null) => write({ selected });
  const close = () => {
    keyed.current = true;
    open(null);
  };

  // Escape closes the panel and returns to the day it was opened from.
  const closeRef = useRef(close);
  useEffect(() => {
    closeRef.current = close;
  });
  useEffect(() => {
    if (!panelOpen) return undefined;
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      event.preventDefault();
      closeRef.current();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [panelOpen]);

  const onGridKey = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const next = focusMove(focus, event.key);
    if (next !== null) {
      event.preventDefault();
      moveTo(next);
      return;
    }
    if (event.key === 'Enter' && (event.target as HTMLElement).dataset.day === focus) {
      event.preventDefault();
      open({ kind: 'day', day: focus });
    }
  };

  const sports = useMemo(() => {
    const listed = sportsOf(held);
    return [...listed, ...address.sports.filter((sport) => !listed.includes(sport))];
  }, [held, address.sports]);
  const toggleSport = (sport: string) =>
    write(
      {
        sports: address.sports.includes(sport)
          ? address.sports.filter((each) => each !== sport)
          : [...address.sports, sport],
      },
      true
    );

  const saveCsv = () =>
    saveText(
      tableFileName('calendar', monthKey),
      'text/csv',
      calendarCsv(held, address.sports, {
        header: {
          day: t('connectPage.calendar.colDay'),
          kind: t('connectPage.calendar.colKind'),
          owner: t('connectPage.calendar.colOwner'),
          name: t('connectPage.calendar.colName'),
          sport: t('connectPage.fitness.sport'),
          time: t('connectPage.facts.time'),
          distance: t('connectPage.facts.distance'),
          load: t('connectPage.facts.trainingLoad'),
        },
        done: t('connectPage.calendar.done'),
        planned: t('connectPage.calendar.planned'),
        owners: {
          athlete: t('connectPage.calendar.line.ownerAthlete'),
          source: t('connectPage.calendar.line.ownerSource'),
        },
        day: dayTextOf,
        sport: sportName,
        time: (seconds) => totalClock(seconds) ?? '',
        distance: (metres) => km(metres) ?? '',
      })
    );

  const title = monthTitleOf(firstOfMonth(month));
  const notes = screen ? monthNotes(held, month, address.sports, read.plan === 'none', pairs) : [];

  return (
    <section id="calendar-page" data-panel={panelOpen || undefined}>
      <PageHeader
        start={
          <div className="calendar-bar">
            <div className="calendar-nav">
              <IconButton
                icon="chevron-left"
                label={t('connectPage.calendar.previousMonth')}
                onClick={() => write({ month: addMonths(month, -1), selected: null })}
              />
              <h2 id="calendar-month" aria-live="polite">
                {title}
              </h2>
              <IconButton
                icon="chevron-right"
                label={t('connectPage.calendar.nextMonth')}
                onClick={() => write({ month: addMonths(month, 1), selected: null })}
              />
              <Button size="sm" variant="secondary" onClick={goToday}>
                {t('connectPage.calendar.today')}
              </Button>
            </div>
            {sports.length > 0 ? (
              <ChipGroup label={t('connectPage.fitness.sport')}>
                {sports.map((sport) => (
                  <Chip
                    key={sport}
                    compact
                    selected={address.sports.includes(sport)}
                    onToggle={() => toggleSport(sport)}
                  >
                    {sportName(sport)}
                  </Chip>
                ))}
              </ChipGroup>
            ) : null}
          </div>
        }
        views={
          <CalendarViewSwitch
            view={viewOf(address)}
            onChange={(view) => onAddress(switchView(address, view, today))}
          />
        }
        more={{
          label: t('connectPage.calendar.more'),
          trigger: t('connectPage.activity.more'),
          groups: {
            files: [
              {
                id: 'calendar-csv',
                label: t('connectPage.calendar.saveCsv'),
                onSelect: saveCsv,
                disabled: screen === undefined,
              },
            ],
          },
        }}
      />
      {read.plan === 'fetching' ? (
        <Alert tone="info" id="calendar-fetching">
          {t('connectPage.calendar.fetching')}
        </Alert>
      ) : read.plan === 'failed' ? (
        <div id="calendar-fetch-failed" className="calendar-notice">
          <Alert tone="warning">{t('connectPage.calendar.fetchFailed')}</Alert>
          <Button size="sm" variant="secondary" onClick={read.retryPlan}>
            {t('connectPage.read.retry')}
          </Button>
        </div>
      ) : null}
      {address.sports.length > 0 && screen ? (
        <p id="calendar-filter-note" className="calendar-note">
          {t('connectPage.calendar.totalsAllSports')}
        </p>
      ) : null}
      {notes.map((note) => (
        <p key={note} id={`calendar-${note}`} className="calendar-note" role="status">
          {note === 'empty'
            ? t('connectPage.calendar.empty', { month: title })
            : note === 'nothingPlanned'
              ? t('connectPage.calendar.month.nothingPlanned', { month: title })
              : t('connectPage.calendar.month.noActivities', { month: title })}
        </p>
      ))}
      <div className="calendar-body">
        {screen === undefined ? (
          read.error ? (
            <ReadNotice
              error={read.error}
              subject={t('connectPage.calendar.heading')}
              onRetry={read.retry}
            />
          ) : (
            <Skeleton shape="rows" lines={6} label={t('connectPage.read.loading')} />
          )
        ) : (
          <MonthGrid
            gridRef={grid}
            month={month}
            days={days}
            weeks={screen.weeks}
            firstWeekday={screen.firstWeekday}
            today={screen.today}
            focus={focus}
            sports={address.sports}
            pairs={pairs}
            selected={address.selected}
            onKeyDown={onGridKey}
            onFocusDay={setFocus}
            onOpen={open}
          />
        )}
        {panelOpen && screen ? (
          <SidePanel
            screen={screen}
            selected={address.selected as Selected}
            sports={address.sports}
            pairs={pairs}
            onOpen={open}
            onClose={close}
          />
        ) : null}
      </div>
    </section>
  );
}

function MonthGrid({
  gridRef,
  month,
  days,
  weeks,
  firstWeekday,
  today,
  focus,
  sports,
  pairs,
  selected,
  onKeyDown,
  onFocusDay,
  onOpen,
}: {
  gridRef: React.RefObject<HTMLDivElement | null>;
  month: Month;
  days: (CalendarDay | null)[];
  weeks: readonly CalendarWeek[];
  firstWeekday: number;
  today: string;
  focus: string;
  sports: readonly string[];
  pairs: ReadonlyMap<number, CalendarActivity>;
  selected: Selected | null;
  onKeyDown: (event: KeyboardEvent<HTMLDivElement>) => void;
  onFocusDay: (day: string) => void;
  onOpen: (selected: Selected) => void;
}) {
  const { t } = useTranslation();
  const dates = gridDays(month, firstWeekday);
  const rows = gridWeeks(dates);
  const byDate = new Map(days.map((day, at) => [dates[at] as string, day]));
  const header = rows[0] ?? [];
  return (
    <div
      id="calendar-grid"
      ref={gridRef}
      role="grid"
      aria-labelledby="calendar-month"
      onKeyDown={onKeyDown}
    >
      <div role="row" className="calendar-row calendar-head">
        {header.map((day) => (
          <div role="columnheader" key={day} className="calendar-weekday">
            <abbr title={weekdayOf(day, true)}>{weekdayOf(day)}</abbr>
          </div>
        ))}
        <div role="columnheader" className="calendar-weekday">
          {t('connectPage.calendar.week')}
        </div>
      </div>
      {rows.map((row) => (
        <div role="row" className="calendar-row" key={row[0]}>
          {row.map((date) => (
            <DayCell
              key={date}
              date={date}
              day={byDate.get(date) ?? null}
              outside={monthText(monthOf(date)) !== monthText(month)}
              today={date === today}
              focused={date === focus}
              sports={sports}
              pairs={pairs}
              todayDate={today}
              selected={selected}
              onFocusDay={onFocusDay}
              onOpen={onOpen}
            />
          ))}
          <WeekCell week={weekOfRow(weeks, row)} />
        </div>
      ))}
    </div>
  );
}

function DayCell({
  date,
  day,
  outside,
  today,
  focused,
  sports,
  pairs,
  todayDate,
  selected,
  onFocusDay,
  onOpen,
}: {
  date: string;
  day: CalendarDay | null;
  outside: boolean;
  today: boolean;
  focused: boolean;
  sports: readonly string[];
  pairs: ReadonlyMap<number, CalendarActivity>;
  todayDate: string;
  selected: Selected | null;
  onFocusDay: (day: string) => void;
  onOpen: (selected: Selected) => void;
}) {
  const { t } = useTranslation();
  const items = day ? dayItems(day, sports, pairs) : [];
  const { shown, more } = overflow(items, CELL_ROOM);
  const dayOpen = selected?.kind === 'day' && selected.day === date;
  return (
    <div
      role="gridcell"
      className="calendar-day"
      data-day={date}
      data-outside={outside || undefined}
      data-today={today || undefined}
      data-open={dayOpen || undefined}
      aria-current={today ? 'date' : undefined}
      aria-selected={dayOpen}
      tabIndex={focused ? 0 : -1}
      onFocus={(event) => {
        if (event.target === event.currentTarget) onFocusDay(date);
      }}
      onClick={(event) => {
        if (event.target === event.currentTarget) onFocusDay(date);
      }}
    >
      <span className="calendar-date" aria-hidden="true">
        {Number(date.slice(8, 10))}
      </span>
      <span className="visually-hidden">
        {`${weekdayOf(date, true)} ${dayTextOf(date)}${today ? `, ${t('connectPage.calendar.today')}` : ''}`}
      </span>
      {shown.length > 0 ? (
        <ul className="calendar-items">
          {shown.map((item) => (
            <li
              key={itemKey(item)}
              className="calendar-item"
              data-kind={item.kind}
              data-open={isSelected(item, selected) || undefined}
            >
              <TitleButton
                tabIndex={focused ? 0 : -1}
                onFocus={() => onFocusDay(date)}
                onClick={() => onOpen(itemSelected(item))}
                onDoubleClick={() => {
                  if (item.kind === 'activity' || item.kind === 'pair')
                    location.hash = activityHref(item.activity.id);
                }}
              >
                <ItemText item={item} todayDate={todayDate} pairs={pairs} />
              </TitleButton>
            </li>
          ))}
          {more > 0 ? (
            <li className="calendar-item calendar-more">
              <TitleButton
                tabIndex={focused ? 0 : -1}
                onFocus={() => onFocusDay(date)}
                onClick={() => onOpen({ kind: 'day', day: date })}
              >
                {t('connectPage.calendar.moreItems', { count: more })}
              </TitleButton>
            </li>
          ) : null}
        </ul>
      ) : null}
    </div>
  );
}

/** A week's totals as the read gives them; a row the read cut no week for prints nothing. */
function WeekCell({ week }: { week: CalendarWeek | null }) {
  const { t } = useTranslation();
  if (!week) return <div role="gridcell" className="calendar-week" />;
  const stats = week.comparison.currentStats;
  const planned = weekPlanned(week);
  return (
    <div role="gridcell" className="calendar-week">
      {stats.count === 0 ? (
        <span className="calendar-week-line">{t('connectPage.calendar.noActivities')}</span>
      ) : (
        <>
          <span className="calendar-week-line">
            {t('connectPage.weekTotal', {
              time: totalClock(stats.totalDuration),
              count: stats.count,
            })}
          </span>
          <span className="calendar-week-line">{km(stats.totalDistance)}</span>
          <span className="calendar-week-line">
            {t('connectPage.calendar.load', { load: Math.round(stats.totalTss) })}
          </span>
        </>
      )}
      {planned ? (
        <span className="calendar-week-line calendar-week-planned">
          {t('connectPage.calendar.weekPlanned', {
            time: totalClock(planned.time),
            load: Math.round(planned.load),
          })}
        </span>
      ) : null}
      {week.partial ? (
        <span className="calendar-week-line calendar-week-partial">
          {t('connectPage.calendar.weekSoFar')}
        </span>
      ) : null}
    </div>
  );
}
