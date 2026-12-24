// The insights page: a grid of the cards the phone's own insights list shows
// (made by the same generators from the phone's reply), then the next planned
// workout with a link to the calendar. A card states its finding once: its kind,
// a headline, one sentence and one link to the page that owns the finding. A click
// on the headline opens the card in a drawer beside the grid with what the face
// does not say: its caption, history, supporting figures and method.

import { Card, CloseButton, PageGrid, PageHeader, Skeleton, TitleButton } from '../ui';
import type { ReadError } from '../query';
import { ReadNotice } from '../shell/StatePanes';
import { useEffect, useMemo, useRef, type ReactNode } from 'react';
import { usePageActionsRegistered } from '../paletteActions';
import { useTranslation } from 'react-i18next';

import type { InsightHistory } from '@/features/insights/types';

import { LineChart } from './FitnessPane';
import { dayText, dayTextOf } from '../format';
import { go, write } from '../router';
import { eventRoute } from '../calendarPage';
import {
  hasHistory,
  insightHref,
  nextWorkout,
  seeAllRoute,
  type PlannedEvent,
} from '../insightsPage';
import { insightsOf, insightsSettings, type Insight, type InsightsParts } from '../insights';

/** The series a card's history draws, or none for a map line or a card without one. */
function seriesOf(history: InsightHistory | undefined) {
  if (!history || !('series' in history)) return [];
  return history.series.filter((series) => series.points.length > 1);
}

/** A card's series over its own dates, every series on the dates of the longest. */
function CardSeries({ insight }: { insight: Insight }) {
  const series = seriesOf(insight.supportingData?.history);
  const longest = series.reduce<(typeof series)[number] | undefined>(
    (held, each) => (held && held.points.length >= each.points.length ? held : each),
    undefined
  );
  if (!longest) return null;
  const printed = (value: number) => {
    const text = longest.format ? longest.format(value) : String(Math.round(value * 100) / 100);
    return longest.unit ? `${text} ${longest.unit}` : text;
  };
  return (
    <LineChart
      labels={longest.points.map((point) => dayText(point.date))}
      lines={series.map((each, n) => ({
        className: n === 0 ? 'line-a' : 'line-b',
        values: longest.points.map((_, at) => each.points[at]?.value ?? null),
      }))}
      names={series.map((each) => each.label)}
      format={printed}
      onPick={(at) => {
        const activityId = longest.points[at]?.activityId;
        if (activityId) go({ screen: 'activity', id: activityId, query: [] });
      }}
    />
  );
}

/**
 * One card in the grid. Its title is the control that opens the card, and the
 * control's overlay covers the card, so a click anywhere on the card opens it.
 */
const titleId = (cardId: string) => `insight-title-${cardId}`;

/**
 * The one link a card carries: the list a category's findings gather in, else the page of the
 * finding's own subject, else none.
 */
function cardLink(insight: Insight): { href: string; seeAll: boolean } | null {
  const list = seeAllRoute(insight.category);
  if (list) return { href: write(list), seeAll: true };
  const href = insightHref(insight.navigationTarget);
  return href ? { href, seeAll: false } : null;
}

function CardTile({
  insight,
  open,
  onOpenCard,
}: {
  insight: Insight;
  open: boolean;
  onOpenCard: (id: string) => void;
}) {
  const { t } = useTranslation();
  const link = cardLink(insight);
  return (
    <li data-category={insight.category} data-priority={insight.priority}>
      <Card
        as="article"
        className="panel card"
        data={{ history: hasHistory(insight) || undefined, open: open || undefined }}
      >
        <p className="category">
          {t(`connectPage.insights.category.${insight.category}` as never)}
        </p>
        <h3>
          <TitleButton
            stretched
            id={titleId(insight.id)}
            aria-expanded={open}
            onClick={() => onOpenCard(insight.id)}
          >
            {insight.title}
          </TitleButton>
        </h3>
        <p className="sentence">{insight.line}</p>
        {link ? (
          <a className="card-link" href={link.href} aria-describedby={titleId(insight.id)}>
            {link.seeAll ? t('connectPage.insights.seeAll') : t('connectPage.insights.openSubject')}
          </a>
        ) : null}
      </Card>
    </li>
  );
}

/** The cards in the engine's order, one grid for every category, each card labelled with its own. */
export function Cards({
  insights,
  openCard,
  onOpenCard,
}: {
  insights: Insight[];
  openCard: string | null;
  onOpenCard: (id: string) => void;
}) {
  return (
    <PageGrid id="insight-cards" className="insight-cards">
      <ul>
        {insights.map((insight) => (
          <CardTile
            key={insight.id}
            insight={insight}
            open={insight.id === openCard}
            onOpenCard={onOpenCard}
          />
        ))}
      </ul>
    </PageGrid>
  );
}

/**
 * The drawer beside the grid: one card's caption, history, figures and method. The sentence and
 * the link stay on the card's face, which is still in view beside it.
 */
function Drawer({ insight, onClose }: { insight: Insight; onClose: () => void }) {
  const { t } = useTranslation();
  const support = insight.supportingData;
  const points = [support?.hero, ...(support?.dataPoints ?? [])].filter(
    (point): point is NonNullable<typeof point> => point !== undefined
  );
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    heading.current?.focus();
  }, [insight.id]);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.defaultPrevented) onClose();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <aside id="insight-drawer" aria-label={insight.title}>
      <header>
        <h3 ref={heading} tabIndex={-1}>
          {insight.title}
        </h3>
        <CloseButton
          data-action="close"
          label={t('connectPage.insights.closeCard', { title: insight.title })}
          onClick={onClose}
        />
      </header>
      {insight.subtitle ? <p className="subtitle">{insight.subtitle}</p> : null}
      {insight.body ? <p className="body">{insight.body}</p> : null}
      <CardSeries insight={insight} />
      {points.length > 0 ? (
        <dl className="figures">
          {points.map((point, at) => (
            <div key={`${point.label}-${at}`}>
              <dt>{point.label}</dt>
              <dd>
                {point.value}
                {point.unit ? ` ${point.unit}` : ''}
              </dd>
            </div>
          ))}
        </dl>
      ) : null}
      {support?.sections?.length ? (
        <ul className="links">
          {support.sections.map((section) => (
            <li key={section.sectionId}>
              <a href={`#/section/${encodeURIComponent(section.sectionId)}`}>
                {section.sectionName}
              </a>
            </li>
          ))}
        </ul>
      ) : null}
      {support?.routes?.length ? (
        <ul className="links">
          {support.routes.map((route) => (
            <li key={route.rowKey}>
              <a href={`#/route/${encodeURIComponent(route.routeId)}`}>{route.routeName}</a>
            </li>
          ))}
        </ul>
      ) : null}
      {insight.methodology ? (
        <section className="method">
          <h4>{t('connectPage.insights.method')}</h4>
          <p>{insight.methodology.description}</p>
          {insight.methodology.formula ? (
            <p>
              <code>{insight.methodology.formula}</code>
            </p>
          ) : null}
        </section>
      ) : null}
    </aside>
  );
}

/** The retry of a planned read the caller gave none for; it is only ever shown with an error. */
const noRetry = () => {};

/**
 * The next planned workout of the coming fortnight, in one line that opens it on the calendar,
 * which holds the plan in full. Until the events have been read the line is a placeholder, and a
 * refused read shows the calendar's notice. The nothing-planned line is printed only for an answer.
 */
function NextPlanned({
  events,
  error,
  onRetry,
}: {
  events: PlannedEvent[] | undefined;
  error: ReadError | null;
  onRetry: () => void;
}) {
  const { t } = useTranslation();
  if (events === undefined) {
    if (error) {
      return (
        <ReadNotice error={error} subject={t('connectPage.calendar.heading')} onRetry={onRetry} />
      );
    }
    return (
      <p id="insights-next-planned" className="next-planned">
        {t('connectPage.read.loading')}
      </p>
    );
  }
  const next = nextWorkout(events);
  return (
    <p id="insights-next-planned" className="next-planned">
      {next ? (
        <>
          {t('connectPage.insights.nextPlanned', { name: next.name, day: dayTextOf(next.day) })}{' '}
          <a href={write(eventRoute(next))}>{t('connectPage.insights.openCalendar')}</a>
        </>
      ) : (
        <>
          {t('connectPage.insights.nothingPlanned')}{' '}
          <a href="#/calendar">{t('connectPage.insights.openCalendar')}</a>
        </>
      )}
    </p>
  );
}

export function InsightsPane({
  parts,
  error,
  loading,
  onRetry,
  openCard,
  onOpenCard,
  planned,
  plannedError,
  onRetryPlanned,
  views,
}: {
  parts: InsightsParts | undefined;
  /** Why the bundle has no answer, with none held. */
  error?: ReadError | null;
  loading?: boolean;
  onRetry: () => void;
  /** The id of the card open in the drawer. */
  openCard: string | null;
  onOpenCard: (id: string | null) => void;
  /** The planned events of the coming fortnight, once the phone has answered; the next workout is named. */
  planned: PlannedEvent[] | undefined;
  /** Why the planned events have no answer, with none held. */
  plannedError?: ReadError | null;
  onRetryPlanned?: () => void;
  /** The saved views control of the page header. */
  views?: ReactNode;
}) {
  const { t } = useTranslation();
  const unitSystem = parts?.profile?.unitSystem;
  const settings = useMemo(
    () => insightsSettings(parts?.settings, unitSystem),
    [parts?.settings, unitSystem]
  );
  const { insights, failed } = useMemo(
    () =>
      insightsOf(parts?.data, settings, (key, params) => String(t(key as never, params as never))),
    [parts?.data, settings, t]
  );
  const data = parts?.data;
  // Each card is reached by its title from the palette, as a click on the card opens it.
  usePageActionsRegistered(
    insights.map((insight) => ({
      id: `insight-${insight.id}`,
      label: insight.title,
      run: () => onOpenCard(insight.id),
    }))
  );
  const openInsight = insights.find((each) => each.id === openCard);
  const shown = useRef<string | null>(null);
  useEffect(() => {
    const was = shown.current;
    shown.current = openInsight?.id ?? null;
    if (was && !openInsight) document.getElementById(titleId(was))?.focus();
  }, [openInsight]);
  return (
    <section id="insights-page">
      <PageHeader views={views} />
      {data === undefined ? (
        error ? (
          <ReadNotice
            error={error}
            subject={t('connectPage.read.subject.insights')}
            onRetry={onRetry}
          />
        ) : loading === false ? null : (
          <div>
            <Skeleton shape="cards" lines={6} label={t('connectPage.insights.waiting')} />
          </div>
        )
      ) : (
        <>
          <div className={openInsight ? 'cards-row with-drawer' : 'cards-row'}>
            {failed ? (
              <p id="insights-failed" role="status">
                {t('connectPage.insights.failed')}
              </p>
            ) : insights.length === 0 ? (
              <p id="insights-empty">{t('connectPage.insights.empty')}</p>
            ) : (
              <Cards
                insights={insights}
                openCard={openInsight?.id ?? null}
                onOpenCard={(id) => onOpenCard(id === openInsight?.id ? null : id)}
              />
            )}
            {openInsight ? <Drawer insight={openInsight} onClose={() => onOpenCard(null)} /> : null}
          </div>
          <NextPlanned
            events={planned}
            error={plannedError ?? null}
            onRetry={onRetryPlanned ?? noRetry}
          />
        </>
      )}
    </section>
  );
}
