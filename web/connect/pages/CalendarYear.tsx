// The calendar's Year view: a bar for each week of the year with the load done, the planned load
// outlined on the weeks that have one, the source's projected fitness as a line through the planned
// days that carry it, a marker with its name for each race, target and season start, and a strip of
// the year's days shaded by load. Everything it draws comes from `calendar.screen` at the weeks
// grain; the page only places it.

import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';

import {
  calendarRoute,
  readCalendarRoute,
  switchView,
  yearStep,
  yearView,
  yearWeekMove,
  type CalendarAddress,
  type CalendarScreen,
  type YearWeek,
} from '../calendarPage';
import { useCalendarYear, type CalendarRead } from '../calendarReads';
import { dayTextOf } from '../format';
import { localDay } from '../insightsPage';
import { go, inField, replaceRoute } from '../router';
import { registerShortcuts, useSingleKeyShortcuts } from '../shortcuts';
import { ReadNotice } from '../shell/StatePanes';
import { Alert, Button, IconButton, PageHeader, Skeleton } from '../ui';
import { CalendarViewSwitch } from './CalendarViewSwitch';
import type { PageProps } from './types';

const WEEK_WIDTH = 16;
const CHART_HEIGHT = 220;
const STRIP_HEIGHT = 14;
const MARKER_ROOM = 22;

export function CalendarYearPage({ route }: PageProps) {
  const address = readCalendarRoute(route);
  const year = address.year ?? new Date().getFullYear();
  const read = useCalendarYear(year);
  return (
    <CalendarYearPane
      address={address}
      year={year}
      read={read}
      onAddress={(next, replace) => (replace ? replaceRoute : go)(calendarRoute(next))}
    />
  );
}

export function CalendarYearPane({
  address,
  year,
  read,
  onAddress,
}: {
  address: CalendarAddress;
  year: number;
  read: CalendarRead;
  onAddress: (next: CalendarAddress, replace?: boolean) => void;
}) {
  const { t } = useTranslation();
  const [singleKeys] = useSingleKeyShortcuts();
  const screen = read.screen;
  const view = useMemo(() => (screen ? yearView(screen) : null), [screen]);
  const today = screen?.today ?? localDay(new Date());

  const toMonth = (day?: string) =>
    onAddress({
      ...address,
      year: null,
      week: null,
      month: {
        year: Number((day ?? today).slice(0, 4)),
        month: Number((day ?? today).slice(5, 7)),
      },
      selected: day ? { kind: 'day', day } : null,
    });
  const toYear = (next: number) => onAddress({ ...address, year: next, selected: null });
  const toToday = () => toYear(Number(today.slice(0, 4)));
  // The month view opens on the month of today when the year is the current one, else on January.
  const leave = () =>
    toMonth(Number(today.slice(0, 4)) === year ? today : `${String(year).padStart(4, '0')}-01-01`);

  useEffect(
    () =>
      registerShortcuts([
        { keys: ['←', '→'], label: 'connectPage.keys.calendarWeek', group: 'page' },
        { keys: ['PgUp', 'PgDn'], label: 'connectPage.keys.calendarYear', group: 'page' },
        { keys: ['T'], label: 'connectPage.keys.calendarToday', group: 'page' },
        { keys: ['W', 'Y'], label: 'connectPage.keys.calendarView', group: 'page' },
        { keys: ['Enter'], label: 'connectPage.keys.calendarOpenWeek', group: 'page' },
      ]),
    []
  );

  const toWeek = () => onAddress(switchView(address, 'week', today));
  const keysRef = useRef({ leave, toToday, toWeek });
  useEffect(() => {
    keysRef.current = { leave, toToday, toWeek };
  });
  useEffect(() => {
    if (!singleKeys) return undefined;
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.ctrlKey || event.metaKey || event.altKey || event.defaultPrevented) return;
      if (inField(event.target as HTMLElement | null)) return;
      const key = event.key.toLowerCase();
      if (key !== 't' && key !== 'y' && key !== 'w') return;
      event.preventDefault();
      if (key === 't') keysRef.current.toToday();
      else if (key === 'w') keysRef.current.toWeek();
      else keysRef.current.leave();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [singleKeys]);

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    const step = yearStep(event.key);
    if (step !== null) {
      event.preventDefault();
      toYear(year + step);
    }
  };

  return (
    <section id="calendar-page" data-view="year">
      <PageHeader
        start={
          <div className="calendar-bar">
            <div className="calendar-nav">
              <IconButton
                icon="chevron-left"
                label={t('connectPage.calendar.previousYear')}
                onClick={() => toYear(year - 1)}
              />
              <h2 id="calendar-month" aria-live="polite">
                {year}
              </h2>
              <IconButton
                icon="chevron-right"
                label={t('connectPage.calendar.nextYear')}
                onClick={() => toYear(year + 1)}
              />
              <Button size="sm" variant="secondary" onClick={toToday}>
                {t('connectPage.calendar.today')}
              </Button>
            </div>
          </div>
        }
        views={
          <CalendarViewSwitch
            view="year"
            onChange={(next) => onAddress(switchView(address, next, today))}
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
      <div className="calendar-body" onKeyDown={onKeyDown}>
        {screen === undefined || view === null ? (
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
          <YearChart
            screen={screen}
            weeks={view.weeks}
            projection={view.projection}
            onOpen={toMonth}
          />
        )}
      </div>
    </section>
  );
}

function YearChart({
  screen,
  weeks,
  projection,
  onOpen,
}: {
  screen: CalendarScreen;
  weeks: YearWeek[];
  projection: { day: string; fitness: number }[];
  onOpen: (day: string) => void;
}) {
  const { t } = useTranslation();
  const [focus, setFocus] = useState(() => {
    const current = weeks.find((week) => week.start <= screen.today && screen.today <= week.end);
    return (current ?? weeks[0])?.start ?? '';
  });
  const refs = useRef(new Map<string, SVGGElement>());
  const width = Math.max(weeks.length, 1) * WEEK_WIDTH;
  const top = MARKER_ROOM;
  const base = top + CHART_HEIGHT;
  const loadMax = Math.max(1, ...weeks.map((week) => Math.max(week.done, week.planned ?? 0)));
  const high = (load: number) => (load / loadMax) * CHART_HEIGHT;
  const slot = (day: string) => {
    const at = weeks.findIndex((week) => week.start <= day && day <= week.end);
    const into = at < 0 ? 0 : (Date.parse(day) - Date.parse(weeks[at]?.start ?? day)) / 86_400_000;
    return at * WEEK_WIDTH + ((into + 0.5) / 7) * WEEK_WIDTH;
  };
  const fitness = projection.map((point) => point.fitness);
  const low = Math.min(...fitness);
  const spread = Math.max(...fitness) - low || 1;
  const points = projection.map((point) => ({
    x: slot(point.day),
    y: base - ((point.fitness - low) / spread) * CHART_HEIGHT,
  }));
  const line = points.map((point) => `${point.x.toFixed(1)},${point.y.toFixed(1)}`).join(' ');
  const markers = weeks.flatMap((week) => week.markers);
  const strip = screen.days;
  const peak = Math.max(1, ...strip.map((day) => day.load.total ?? 0));

  const moveTo = (start: string) => {
    if (!weeks.some((week) => week.start === start)) return;
    setFocus(start);
    refs.current.get(start)?.focus();
  };

  return (
    <div id="calendar-year">
      <svg
        viewBox={`0 0 ${width} ${base + STRIP_HEIGHT + 8}`}
        role="group"
        aria-label={t('connectPage.calendar.yearChart')}
        className="calendar-year-chart"
      >
        <line x1={0} x2={width} y1={base} y2={base} className="calendar-year-axis" />
        {weeks.map((week, at) => (
          <g
            key={week.start}
            ref={(node) => {
              if (node) refs.current.set(week.start, node);
              else refs.current.delete(week.start);
            }}
            role="button"
            tabIndex={week.start === focus ? 0 : -1}
            className="calendar-year-week"
            aria-label={t('connectPage.calendar.yearWeek', {
              day: dayTextOf(week.start),
              done: Math.round(week.done),
              planned:
                week.planned === null ? t('connectPage.calendar.noPlan') : Math.round(week.planned),
            })}
            onFocus={() => setFocus(week.start)}
            onClick={() => onOpen(week.start)}
            onKeyDown={(event) => {
              const next = yearWeekMove(week.start, event.key);
              if (next !== null) {
                event.preventDefault();
                event.stopPropagation();
                moveTo(next);
              } else if (event.key === 'Enter') {
                event.preventDefault();
                onOpen(week.start);
              }
            }}
          >
            <rect
              x={at * WEEK_WIDTH}
              y={top}
              width={WEEK_WIDTH}
              height={CHART_HEIGHT}
              className="calendar-year-hit"
            />
            {week.planned !== null ? (
              <rect
                x={at * WEEK_WIDTH + 2}
                y={base - high(week.planned)}
                width={WEEK_WIDTH - 4}
                height={high(week.planned)}
                className="calendar-year-planned"
              />
            ) : null}
            {week.done > 0 ? (
              <rect
                x={at * WEEK_WIDTH + 2}
                y={base - high(week.done)}
                width={WEEK_WIDTH - 4}
                height={high(week.done)}
                className="calendar-year-done"
              />
            ) : null}
          </g>
        ))}
        {points.length > 1 ? (
          <polyline points={line} className="calendar-year-projection" aria-hidden="true" />
        ) : null}
        {points.map((point) => (
          <circle
            key={point.x}
            cx={point.x}
            cy={point.y}
            r={2.5}
            className="calendar-year-projected-day"
            aria-hidden="true"
          />
        ))}
        {markers.map((marker) => (
          <g key={marker.id} className="calendar-year-marker" data-category={marker.category}>
            <title>{`${t(`connectPage.calendar.category.${marker.category}`)}: ${marker.name}, ${dayTextOf(marker.day)}`}</title>
            <line x1={slot(marker.day)} x2={slot(marker.day)} y1={top - 6} y2={base} />
            <path d={`M${slot(marker.day) - 5},${top - 16} h10 l-5,10 z`} />
          </g>
        ))}
        {strip.map((day) => (
          <rect
            key={day.date}
            x={slot(day.date) - WEEK_WIDTH / 14}
            y={base + 8}
            width={WEEK_WIDTH / 7}
            height={STRIP_HEIGHT}
            className="calendar-year-day"
            style={{
              opacity: day.load.total === null ? 0.08 : 0.15 + 0.85 * (day.load.total / peak),
            }}
            onClick={() => onOpen(day.date)}
          >
            <title>{`${dayTextOf(day.date)}${day.load.total === null ? '' : `: ${Math.round(day.load.total)}`}`}</title>
          </rect>
        ))}
      </svg>
      <ul className="calendar-year-legend">
        <li data-key="done">{t('connectPage.calendar.legendDone')}</li>
        {weeks.some((week) => week.planned !== null) ? (
          <li data-key="planned">{t('connectPage.calendar.legendPlanned')}</li>
        ) : null}
        {line !== '' ? (
          <li data-key="projection">{t('connectPage.calendar.legendProjection')}</li>
        ) : null}
      </ul>
      {markers.length > 0 ? (
        <ul className="calendar-year-markers" aria-label={t('connectPage.calendar.markers')}>
          {markers.map((marker) => (
            <li key={marker.id}>
              <span>{t(`connectPage.calendar.category.${marker.category}`)}</span>{' '}
              <strong>{marker.name}</strong> {dayTextOf(marker.day)}
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
