// The parts of the calendar pages the month and the week share: an item's line in a day, and the
// side panel that opens an activity, a planned event or a whole day.
import { useEffect, useRef, type ReactNode } from 'react';
import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';

import {
  dayItems,
  itemSelected,
  pairRows,
  pairShowsPlanned,
  type PairRow,
  planState,
  type CalendarActivity,
  type CalendarDay,
  type CalendarScreen,
  type DayItem,
  type PlanState,
  type PlannedEvent,
  type Selected,
  lineName,
  lineOf,
  mondayOf,
  sportsOf,
} from '../calendarPage';
import { totalClock, dayTextOf, km, plainNumber, weekdayOf, weight } from '../format';
import { useSportName } from '../names';
import { Preview } from '../ObjectPreview';
import { StepBar } from '../StepBar';
import { Badge, Button, CloseButton, PreviewFrame, TitleButton } from '../ui';
import { AddLine, LinePanel } from './CalendarLines';

export const activityHref = (id: string) => `#/activity/${encodeURIComponent(id)}`;

/** A stable key for an item in a list. */
export function itemKey(item: DayItem): string {
  if (item.kind === 'line') return `line-${item.line.key}`;
  return item.kind === 'event' ? `event-${item.event.id}` : `${item.kind}-${item.activity.id}`;
}

function itemName(item: DayItem): string {
  if (item.kind === 'line') return item.line.name;
  return item.kind === 'event'
    ? item.event.name
    : item.kind === 'pair'
      ? item.activity.name
      : item.activity.name;
}

function itemTime(item: DayItem): string | null {
  if (item.kind === 'line') return null;
  return item.kind === 'event'
    ? totalClock(item.event.movingTime)
    : totalClock(item.activity.movingTime);
}

/**
 * An item's line: a mark that sets planned, done and paired apart by shape, its name and its time.
 * A planned or paired item says so in words for assistive technology, which the mark does not
 * reach, and a past workout nothing answered says so in words on the line.
 */
export function ItemText({
  item,
  todayDate,
  pairs,
}: {
  item: DayItem;
  todayDate: string;
  pairs: ReadonlyMap<number, CalendarActivity>;
}) {
  const { t } = useTranslation();
  const time = itemTime(item);
  const state = item.kind === 'event' ? planState(item.event, todayDate, pairs) : null;
  const mark =
    item.kind === 'line' ? '◇' : item.kind === 'event' ? '○' : item.kind === 'pair' ? '◉' : '●';
  const word =
    item.kind === 'pair'
      ? t('connectPage.calendar.pairedItem')
      : item.kind === 'line'
        ? t('connectPage.calendar.line.own')
        : item.kind === 'event'
          ? t('connectPage.calendar.planned')
          : null;
  return (
    <>
      <span className="calendar-item-mark" aria-hidden="true">
        {mark}
      </span>
      {word ? <span className="visually-hidden">{`${word}: `}</span> : null}
      <span className="calendar-item-name">{itemName(item)}</span>
      {time ? <span className="calendar-item-time">{` ${time}`}</span> : null}
      {state === 'unpaired' ? (
        <span className="calendar-item-state">{` ${t('connectPage.calendar.noPaired')}`}</span>
      ) : null}
    </>
  );
}

/** The panel's title: the activity's or the event's name, or the day. */
function panelTitle(
  screen: CalendarScreen,
  selected: Selected,
  sportName: (sport: string) => string
): string | null {
  if (selected.kind === 'day') return `${weekdayOf(selected.day, true)} ${dayTextOf(selected.day)}`;
  for (const day of screen.days) {
    if (selected.kind === 'line') {
      const found = lineOf(screen, selected.key);
      return found ? lineName(found, sportName) : null;
    }
    if (selected.kind === 'activity') {
      const found = day.activities.find((activity) => activity.id === selected.id);
      if (found) return found.name;
    } else {
      const found = day.events.find((event) => event.id === selected.id);
      if (found) return found.name;
    }
  }
  return null;
}

export function SidePanel({
  screen,
  selected,
  sports,
  pairs,
  onOpen,
  onClose,
}: {
  screen: CalendarScreen;
  selected: Selected;
  sports: readonly string[];
  pairs: ReadonlyMap<number, CalendarActivity>;
  onOpen: (selected: Selected) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const heading = useRef<HTMLElement>(null);
  const sportName = useSportName();
  const title = panelTitle(screen, selected, sportName) ?? t('connectPage.calendar.panel');
  useEffect(() => {
    heading.current?.focus();
  }, [title]);
  let body: ReactNode;
  if (selected.kind === 'activity') {
    body = <Preview kind="activity" id={selected.id} />;
  } else if (selected.kind === 'line') {
    const line = lineOf(screen, selected.key);
    body = line ? (
      <LinePanel line={line} onGone={onClose} />
    ) : (
      <p className="calendar-note">{t('connectPage.calendar.notOnView')}</p>
    );
  } else if (selected.kind === 'event') {
    const event = screen.days
      .flatMap((day) => day.events)
      .find((candidate) => candidate.id === selected.id);
    body = event ? (
      <EventPanel
        event={event}
        activity={pairs.get(event.id) ?? null}
        state={planState(event, screen.today, pairs)}
        onOpen={onOpen}
      />
    ) : (
      <p className="calendar-note">{t('connectPage.calendar.notOnView')}</p>
    );
  } else {
    const day = screen.days.find((candidate) => candidate.date === selected.day);
    body = (
      <DayPanel
        day={day ?? null}
        sports={sports}
        pairs={pairs}
        todayDate={screen.today}
        onOpen={onOpen}
      />
    );
  }
  return (
    <PreviewFrame id="calendar-panel" label={t('connectPage.calendar.panel')}>
      <header className="calendar-panel-head">
        {selected.kind === 'activity' ? (
          <span className="calendar-panel-kind" ref={heading} tabIndex={-1}>
            {t('connectPage.calendar.done')}
          </span>
        ) : (
          <h3
            id="calendar-panel-title"
            ref={heading as React.RefObject<HTMLHeadingElement | null>}
            tabIndex={-1}
          >
            {title}
          </h3>
        )}
        <CloseButton
          data-action="close"
          label={t('connectPage.calendar.closePanel')}
          onClick={onClose}
        />
      </header>
      {body}
    </PreviewFrame>
  );
}

function DayPanel({
  day,
  sports,
  pairs,
  todayDate,
  onOpen,
}: {
  day: CalendarDay | null;
  sports: readonly string[];
  pairs: ReadonlyMap<number, CalendarActivity>;
  todayDate: string;
  onOpen: (selected: Selected) => void;
}) {
  const { t } = useTranslation();
  const items = day ? dayItems(day, sports, pairs) : [];
  return (
    <section className="calendar-day-panel" aria-labelledby="calendar-panel-title">
      {items.length === 0 ? (
        <p className="calendar-note">{t('connectPage.calendar.dayEmpty')}</p>
      ) : (
        <ul className="calendar-day-list">
          {items.map((item) => (
            <li key={itemKey(item)} className="calendar-item" data-kind={item.kind}>
              <TitleButton onClick={() => onOpen(itemSelected(item))}>
                <ItemText item={item} todayDate={todayDate} pairs={pairs} />
              </TitleButton>
            </li>
          ))}
        </ul>
      )}
      {day ? (
        <AddLine week={mondayOf(day.date)} day={day.date} sport={sportsOf([day])[0] ?? 'Ride'} />
      ) : null}
    </section>
  );
}

const ABSOLUTE_UNITS = { watts: 'W', bpm: 'bpm' } as const;

/**
 * One target: in watts or beats when the plan carries a threshold to convert by, else as the plan
 * wrote it, a range or one value in its own units.
 */
function targetText(target: PlannedEvent['lines'][number]['targets'][number]): string {
  const range = (low: string, high: string) => (low === high ? low : `${low}–${high}`);
  if (target.absolute) {
    const { low, high, units } = target.absolute;
    return `${range(String(Math.round(low)), String(Math.round(high)))} ${ABSOLUTE_UNITS[units]}`;
  }
  return `${range(plainNumber(target.low), plainNumber(target.high))} ${target.units}`;
}

/** One side of a pair row as text; a figure no source gave is a dash. */
function pairFigure(figure: PairRow['planned']): string {
  switch (figure.kind) {
    case 'seconds':
      return totalClock(figure.value) ?? '–';
    case 'metres':
      return km(figure.value) ?? '–';
    case 'load':
      return figure.value == null ? '–' : String(Math.round(figure.value));
    case 'sets':
      return (
        figure.sets
          .map((set) =>
            [set.reps, set.weightKg == null ? null : weight(set.weightKg)]
              .filter((part) => part != null)
              .join(' × ')
          )
          .join(', ') || '–'
      );
    default:
      return '–';
  }
}

function pairLabel(row: PairRow, t: TFunction): string {
  if (row.kind === 'time') return t('connectPage.facts.time');
  if (row.kind === 'distance') return t('connectPage.facts.distance');
  if (row.kind === 'load') return t('connectPage.facts.trainingLoad');
  return row.label;
}

/** Planned and done side by side, two columns, with no difference. */
function PairTable({ activity }: { activity: CalendarActivity }) {
  const { t } = useTranslation();
  const showPlanned = pairShowsPlanned(activity);
  return (
    <table className="calendar-pair">
      <thead>
        <tr>
          <th scope="col" />
          {showPlanned ? <th scope="col">{t('connectPage.calendar.planned')}</th> : null}
          <th scope="col">{t('connectPage.calendar.done')}</th>
        </tr>
      </thead>
      <tbody>
        {pairRows(activity).map((row, index) => (
          <tr
            key={`${row.kind}-${row.category ?? ''}-${row.exerciseName ?? ''}-${index}`}
            data-row={row.kind}
          >
            <th scope="row">{pairLabel(row, t)}</th>
            {showPlanned ? <td>{pairFigure(row.planned)}</td> : null}
            <td>{pairFigure(row.done)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function EventPanel({
  event,
  activity,
  state,
  onOpen,
}: {
  event: PlannedEvent;
  activity: CalendarActivity | null;
  state: PlanState | null;
  onOpen: (selected: Selected) => void;
}) {
  const { t } = useTranslation();
  const sportName = useSportName();
  return (
    <section className="calendar-event" aria-labelledby="calendar-panel-title">
      <Badge tone="neutral">{t(`connectPage.calendar.category.${event.category}`)}</Badge>
      {state === 'planned' ? (
        <p className="calendar-note calendar-plan-state">{t('connectPage.calendar.planned')}</p>
      ) : null}
      {state === 'unpaired' ? (
        <div className="calendar-plan-state">
          <p className="calendar-note">{t('connectPage.calendar.noPaired')}</p>
          <Button
            size="sm"
            variant="secondary"
            onClick={() => onOpen({ kind: 'day', day: event.day })}
          >
            {t('connectPage.calendar.showDay')}
          </Button>
        </div>
      ) : null}
      {activity ? (
        <>
          <PairTable activity={activity} />
          <a className="calendar-pair-link" href={activityHref(activity.id)}>
            {activity.name}
          </a>
        </>
      ) : state === 'paired' ? (
        <p className="calendar-note">{t('connectPage.calendar.pairedMissing')}</p>
      ) : null}
      <dl className="calendar-facts">
        <dt>{t('connectPage.calendar.colDay')}</dt>
        <dd>{`${weekdayOf(event.day, true)} ${dayTextOf(event.day)}`}</dd>
        <dt>{t('connectPage.fitness.sport')}</dt>
        <dd>{sportName(event.sport)}</dd>
        {event.movingTime !== null ? (
          <>
            <dt>{t('connectPage.calendar.plannedTime')}</dt>
            <dd>{totalClock(event.movingTime)}</dd>
          </>
        ) : null}
        {event.distance !== null ? (
          <>
            <dt>{t('connectPage.calendar.plannedDistance')}</dt>
            <dd>{km(event.distance)}</dd>
          </>
        ) : null}
        {event.trainingLoad !== null ? (
          <>
            <dt>{t('connectPage.calendar.plannedLoad')}</dt>
            <dd>{Math.round(event.trainingLoad)}</dd>
          </>
        ) : null}
      </dl>
      <StepBar blocks={event.bar} />
      {event.lines.length > 0 ? (
        <ol className="calendar-lines">
          {event.lines.map((line, at) => (
            <li key={at} data-kind={line.kind}>
              <span>{line.text}</span>
              {line.targets.length > 0 ? (
                <span className="calendar-line-targets">
                  {line.targets.map(targetText).join(', ')}
                </span>
              ) : null}
            </li>
          ))}
        </ol>
      ) : null}
      {event.description ? <p className="calendar-description">{event.description}</p> : null}
    </section>
  );
}
