// The calendar's Week view: seven day columns, each listing what was done and what is planned on
// the day, a planned workout with its step bar, and a header of the week's totals done and planned
// beside the week before. Everything it prints comes from `calendar.screen` at the days grain; the
// page only places it. The panel, the sport filter and the day keys are the month's.

import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';

import {
  addDays,
  calendarRoute,
  dayItems,
  isSelected,
  itemSelected,
  mondayOf,
  pairIndex,
  readCalendarRoute,
  sportsOf,
  switchView,
  weekDays,
  weekFocusMove,
  weekHolding,
  weekPlanned,
  type CalendarActivity,
  type CalendarAddress,
  type CalendarDay,
  type CalendarWeek,
  type DayItem,
  type Selected,
} from '../calendarPage';
import { useCalendarWeek, type CalendarRead } from '../calendarReads';
import { totalClock, dayTextOf, km, weekdayOf } from '../format';
import { changesOf } from '../comparison';
import { localDay } from '../insightsPage';
import { go, inField, replaceRoute } from '../router';
import { registerShortcuts, useSingleKeyShortcuts } from '../shortcuts';
import { ReadNotice } from '../shell/StatePanes';
import { StepBar } from '../StepBar';
import { useSportName } from '../names';
import {
  Alert,
  Button,
  Chip,
  ChipGroup,
  IconButton,
  PageHeader,
  Skeleton,
  StatStrip,
  StatTile,
  TitleButton,
} from '../ui';
import { AddLine, FillWeek, UndatedRow } from './CalendarLines';
import { activityHref, ItemText, itemKey, SidePanel } from './CalendarPanel';
import { CalendarViewSwitch } from './CalendarViewSwitch';
import type { PageProps } from './types';

export function CalendarWeekPage({ route }: PageProps) {
  const address = readCalendarRoute(route);
  const monday = address.week ?? mondayOf(localDay(new Date()));
  const read = useCalendarWeek(monday);
  return (
    <CalendarWeekPane
      address={address}
      monday={monday}
      read={read}
      onAddress={(next, replace) => (replace ? replaceRoute : go)(calendarRoute(next))}
    />
  );
}

/** The day the week's focus starts on: the open item's, today when the week holds it, else Monday. */
function startDay(
  monday: string,
  days: readonly CalendarDay[],
  today: string,
  selected: Selected | null
) {
  if (selected?.kind === 'day' && weekDays(monday).includes(selected.day)) return selected.day;
  const open = days.find(
    (day) =>
      (selected?.kind === 'activity' && day.activities.some((each) => each.id === selected.id)) ||
      (selected?.kind === 'event' && day.events.some((each) => each.id === selected.id)) ||
      (selected?.kind === 'line' && day.lines.some((each) => each.key === selected.key))
  );
  if (open) return open.date;
  return weekDays(monday).includes(today) ? today : monday;
}

function CalendarWeekPane({
  address,
  monday,
  read,
  onAddress,
}: {
  address: CalendarAddress;
  monday: string;
  read: CalendarRead;
  /** Writes the address; `replace` for a move that should not add a history entry. */
  onAddress: (next: CalendarAddress, replace?: boolean) => void;
}) {
  const { t } = useTranslation();
  const sportName = useSportName();
  const [singleKeys] = useSingleKeyShortcuts();
  const screen = read.screen;
  const today = screen?.today ?? localDay(new Date());
  const dates = useMemo(() => weekDays(monday), [monday]);
  const days = useMemo(() => {
    const listed = new Map((screen?.days ?? []).map((day) => [day.date, day]));
    return dates.map((date) => listed.get(date) ?? null);
  }, [screen, dates]);
  const held = days.filter((day): day is CalendarDay => day !== null);
  const pairs = useMemo(() => pairIndex(screen?.days ?? []), [screen]);
  const [focus, setFocus] = useState(() => startDay(monday, held, today, address.selected));
  const columns = useRef<HTMLDivElement>(null);
  // Set when a key moved the focus, so the new column takes focus once it is drawn.
  const keyed = useRef(false);

  const [focusWeek, setFocusWeek] = useState(monday);
  if (focusWeek !== monday) {
    setFocusWeek(monday);
    if (!dates.includes(focus)) setFocus(startDay(monday, held, today, address.selected));
  }

  const panelOpen = address.selected !== null;
  useEffect(() => {
    if (!keyed.current) return undefined;
    const frame = requestAnimationFrame(() => {
      const heading = columns.current?.querySelector<HTMLElement>(`[data-day-heading="${focus}"]`);
      if (!heading) return;
      keyed.current = false;
      heading.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, [focus, screen, panelOpen]);

  const write = (changes: Partial<CalendarAddress>, replace = false) =>
    onAddress({ ...address, ...changes }, replace);
  const toWeek = (start: string) => write({ week: start, selected: null });

  const moveTo = (day: string) => {
    keyed.current = true;
    setFocus(day);
    if (!dates.includes(day)) write({ week: mondayOf(day) }, true);
  };
  const goToday = () => {
    keyed.current = true;
    setFocus(today);
    toWeek(mondayOf(today));
  };

  useEffect(
    () =>
      registerShortcuts([
        { keys: ['←', '→'], label: 'connectPage.keys.calendarDay', group: 'page' },
        { keys: ['PgUp', 'PgDn'], label: 'connectPage.keys.calendarWeek', group: 'page' },
        { keys: ['T'], label: 'connectPage.keys.calendarToday', group: 'page' },
        { keys: ['Y'], label: 'connectPage.keys.calendarView', group: 'page' },
        { keys: ['Enter'], label: 'connectPage.keys.calendarOpen', group: 'page' },
        { keys: ['Esc'], label: 'connectPage.keys.close', group: 'page' },
      ]),
    []
  );

  const toYear = () => onAddress(switchView(address, 'year', today));
  const goTodayRef = useRef(goToday);
  const toYearRef = useRef(toYear);
  useEffect(() => {
    goTodayRef.current = goToday;
    toYearRef.current = toYear;
  });
  useEffect(() => {
    if (!singleKeys) return undefined;
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.ctrlKey || event.metaKey || event.altKey || event.defaultPrevented) return;
      if (inField(event.target as HTMLElement | null)) return;
      const key = event.key.toLowerCase();
      if (key !== 't' && key !== 'y') return;
      event.preventDefault();
      if (key === 't') goTodayRef.current();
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

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const next = weekFocusMove(focus, event.key);
    if (next !== null) {
      event.preventDefault();
      moveTo(next);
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

  const last = addDays(monday, 6);
  const week = screen ? weekHolding(screen.weeks, monday) : null;

  return (
    <section id="calendar-page" data-view="week" data-panel={panelOpen || undefined}>
      <PageHeader
        start={
          <div className="calendar-bar">
            <div className="calendar-nav">
              <IconButton
                icon="chevron-left"
                label={t('connectPage.calendar.previousWeek')}
                onClick={() => toWeek(addDays(monday, -7))}
              />
              <h2 id="calendar-month" aria-live="polite">
                {`${dayTextOf(monday)} – ${dayTextOf(last)}`}
              </h2>
              <IconButton
                icon="chevron-right"
                label={t('connectPage.calendar.nextWeek')}
                onClick={() => toWeek(addDays(monday, 7))}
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
            view="week"
            onChange={(view) => onAddress(switchView(address, view, today))}
          />
        }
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
          <div id="calendar-week-view">
            <WeekTotals week={week} />
            <div className="calendar-week-plan">
              <AddLine week={monday} day={null} sport={sportsOf(held)[0] ?? 'Ride'} />
              <FillWeek week={monday} />
            </div>
            <UndatedRow lines={week?.undated ?? []} onOpen={(key) => open({ kind: 'line', key })} />
            <div
              id="calendar-week-days"
              ref={columns}
              role="group"
              aria-labelledby="calendar-month"
              onKeyDown={onKeyDown}
            >
              {dates.map((date, at) => (
                <DayColumn
                  key={date}
                  date={date}
                  day={days[at] ?? null}
                  today={date === screen.today}
                  todayDate={screen.today}
                  focused={date === focus}
                  sports={address.sports}
                  pairs={pairs}
                  selected={address.selected}
                  onFocusDay={setFocus}
                  onOpen={open}
                />
              ))}
            </div>
          </div>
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

/** The week's totals done, with the week before beside each, and what is planned. */
function WeekTotals({ week }: { week: CalendarWeek | null }) {
  const { t } = useTranslation();
  if (!week) return null;
  const now = week.comparison.currentStats;
  const before = week.comparison.previousStats;
  const vs = t('connectPage.fitness.vsLastWeek');
  const load = (value: number) => String(Math.round(value));
  const count = (value: number) => String(Math.round(value));
  const planned = weekPlanned(week);
  const changes = changesOf(week.comparison);
  const delta = (allowed: boolean, change: number, size: (value: number) => string) =>
    allowed ? { change, label: vs, size } : undefined;
  return (
    <div id="calendar-week-totals">
      <StatStrip id="calendar-week-done" label={t('connectPage.calendar.week')}>
        <StatTile
          label={t('connectPage.library.activities')}
          value={count(now.count)}
          delta={delta(changes.figures, now.count - before.count, count)}
        />
        <StatTile
          label={t('connectPage.facts.time')}
          value={totalClock(now.totalDuration)}
          delta={delta(
            changes.figures,
            now.totalDuration - before.totalDuration,
            (value) => totalClock(value) ?? ''
          )}
        />
        <StatTile
          label={t('connectPage.facts.distance')}
          value={km(now.totalDistance)}
          delta={delta(
            changes.figures,
            now.totalDistance - before.totalDistance,
            (value) => km(value) ?? ''
          )}
        />
        <StatTile
          label={t('connectPage.fitness.colLoad')}
          value={load(now.totalTss)}
          delta={delta(changes.figures && changes.load, now.totalTss - before.totalTss, load)}
        />
      </StatStrip>
      {changes.note ? (
        <p className="calendar-note">
          {changes.note.key === 'partial'
            ? t('connectPage.periods.partial')
            : t('connectPage.volume.loadless', { n: changes.note.n })}
        </p>
      ) : null}
      {planned ? (
        <p id="calendar-week-planned" className="calendar-note">
          {t('connectPage.calendar.weekPlanned', {
            time: totalClock(planned.time),
            load: Math.round(planned.load),
          })}
        </p>
      ) : null}
    </div>
  );
}

function DayColumn({
  date,
  day,
  today,
  todayDate,
  focused,
  sports,
  pairs,
  selected,
  onFocusDay,
  onOpen,
}: {
  date: string;
  day: CalendarDay | null;
  today: boolean;
  todayDate: string;
  focused: boolean;
  sports: readonly string[];
  pairs: ReadonlyMap<number, CalendarActivity>;
  selected: Selected | null;
  onFocusDay: (day: string) => void;
  onOpen: (selected: Selected) => void;
}) {
  const { t } = useTranslation();
  const items = day ? dayItems(day, sports, pairs) : [];
  const dayOpen = selected?.kind === 'day' && selected.day === date;
  return (
    <section
      className="calendar-week-day"
      data-day={date}
      data-today={today || undefined}
      data-open={dayOpen || undefined}
      aria-current={today ? 'date' : undefined}
    >
      <h3 className="calendar-week-day-head">
        <TitleButton
          inline
          marked={today}
          data-day-heading={date}
          tabIndex={focused ? 0 : -1}
          onFocus={() => onFocusDay(date)}
          onClick={() => onOpen({ kind: 'day', day: date })}
        >
          <span>{weekdayOf(date)}</span>
          <span className="calendar-date">{Number(date.slice(8, 10))}</span>
          {today ? (
            <span className="visually-hidden">{`, ${t('connectPage.calendar.today')}`}</span>
          ) : null}
        </TitleButton>
      </h3>
      <ul className="calendar-items">
        {items.map((item) => (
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
            <ItemFigures item={item} />
          </li>
        ))}
      </ul>
    </section>
  );
}

/** An item's figures under its name: time, distance and load, and a planned workout's step bar. */
function ItemFigures({ item }: { item: DayItem }) {
  const { t } = useTranslation();
  if (item.kind === 'line') return null;
  const source = item.kind === 'event' ? item.event : item.activity;
  const distance = source.distance === null ? null : km(source.distance);
  const load = source.trainingLoad === null ? null : Math.round(source.trainingLoad);
  const bar = item.kind === 'event' || item.kind === 'pair' ? item.event.bar : [];
  return (
    <>
      <span className="calendar-week-figures">
        {[distance, load === null ? null : t('connectPage.calendar.load', { load })]
          .filter((part): part is string => part !== null)
          .join(' · ')}
      </span>
      {bar.length > 0 ? <StepBar blocks={bar} /> : null}
    </>
  );
}
