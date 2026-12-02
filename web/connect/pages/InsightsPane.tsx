// The insights page: a grid of the cards the phone's own insights list shows
// (made by the same generators from the phone's reply, grouped by category),
// the planned events of the coming fortnight, and links to the pages that hold
// the detail. A click on a card's title opens the card in a drawer beside the
// grid with its history, supporting data and method.

import { Card, CloseButton, LinkButton, PageGrid, Skeleton, TitleButton } from '../ui';
import type { ReadError } from '../query';
import { ReadNotice } from '../shell/StatePanes';
import { DataTable } from '../ui/DataTable';
import { tableFileName } from '../ui/tableCsv';
import { useEffect, useMemo, useRef } from 'react';
import { useTranslation } from 'react-i18next';

import type { InsightHistory } from '@/features/insights/types';

import { LineChart, clock } from './FitnessPane';
import { go, write } from '../router';
import { recentRecordsRoute } from '../sectionsList';
import { useTableLabels } from '../tableLabels';
import { hasHistory, insightHref, type PlannedEvent } from '../insightsPage';
import { insightsOf, insightsSettings, type Insight, type InsightsParts } from '../insights';

const dayLabel = (seconds: number) => new Date(seconds * 1000).toISOString().slice(0, 10);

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
      labels={longest.points.map((point) => dayLabel(point.date))}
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
  return (
    <li data-category={insight.category} data-priority={insight.priority}>
      <Card
        as="article"
        className="panel card"
        data={{ history: hasHistory(insight) || undefined, open: open || undefined }}
      >
        <p className="category" data-role="category">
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
        {insight.subtitle ? <p className="subtitle">{insight.subtitle}</p> : null}
        <p className="line">{insight.line}</p>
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

/** The drawer beside the grid: one card's history, its figures and its method. */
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
  const href = insightHref(insight.navigationTarget);
  return (
    <aside id="insight-drawer" aria-label={insight.title}>
      <header>
        <h3 ref={heading} tabIndex={-1}>
          {insight.title}
        </h3>
        {href ? (
          <a data-action="open-subject" href={href}>
            {t('connectPage.insights.openSubject')}
          </a>
        ) : null}
        <CloseButton
          data-action="close"
          label={t('connectPage.insights.closeCard', { title: insight.title })}
          onClick={onClose}
        />
      </header>
      {insight.subtitle ? <p className="subtitle">{insight.subtitle}</p> : null}
      <p className="line">{insight.line}</p>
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

/** The calendar events of the coming fortnight, in the order the phone sent them. */
function PlannedEvents({ events }: { events: PlannedEvent[] }) {
  const { t } = useTranslation();
  const labels = useTableLabels();
  return (
    <section className="panel">
      <h3>{t('connectPage.insights.planned')}</h3>
      {events.length === 0 ? (
        <p id="planned-empty">{t('connectPage.insights.nothingPlannedAhead')}</p>
      ) : (
        <DataTable
          tableClassName="plain-table"
          label={t('connectPage.insights.planned')}
          tableId="planned-events"
          exportName={tableFileName('planned-events')}
          labels={labels}
          columns={[
            {
              key: 'day',
              header: t('connectPage.insights.colDay'),
              cell: (e: PlannedEvent) => e.day,
            },
            {
              key: 'name',
              header: t('connectPage.insights.colEvent'),
              clip: true,
              cell: (e) => e.name,
            },
            { key: 'sport', header: t('connectPage.fitness.sport'), cell: (e) => e.sport },
            {
              key: 'time',
              header: t('connectPage.insights.colPlannedTime'),
              numeric: true,
              cell: (e) => (e.movingTime === null ? '' : clock(e.movingTime)),
            },
            {
              key: 'load',
              header: t('connectPage.insights.colLoad'),
              numeric: true,
              cell: (e) => (e.trainingLoad === null ? '' : Math.round(e.trainingLoad)),
            },
          ]}
          rows={events}
          rowKey={(e) => String(e.id)}
        />
      )}
    </section>
  );
}

/** The one way out the sidebar does not already give: the list of recent records. */
function InsightLinks() {
  const { t } = useTranslation();
  return (
    <nav id="insights-links" className="insight-links" aria-label={t('connectPage.screens.insights')}>
      <LinkButton id="recent-records-list" size="sm" href={write(recentRecordsRoute())}>
        {t('connectPage.insights.recentRecords')}
      </LinkButton>
    </nav>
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
}: {
  parts: InsightsParts | undefined;
  /** Why the bundle has no answer, with none held. */
  error?: ReadError | null;
  loading?: boolean;
  onRetry: () => void;
  /** The id of the card open in the drawer. */
  openCard: string | null;
  onOpenCard: (id: string | null) => void;
  /** The planned events of the coming fortnight, once the phone has answered. */
  planned: PlannedEvent[] | undefined;
}) {
  const { t, i18n } = useTranslation();
  const settings = useMemo(
    () => insightsSettings(parts?.settings, i18n.language),
    [parts?.settings, i18n.language]
  );
  const { insights, failed } = useMemo(
    () =>
      insightsOf(parts?.data, settings, (key, params) => String(t(key as never, params as never))),
    [parts?.data, settings, t]
  );
  const data = parts?.data;
  const openInsight = insights.find((each) => each.id === openCard);
  const shown = useRef<string | null>(null);
  useEffect(() => {
    const was = shown.current;
    shown.current = openInsight?.id ?? null;
    if (was && !openInsight) document.getElementById(titleId(was))?.focus();
  }, [openInsight]);
  return (
    <section id="insights-page">
      {data === undefined ? (
        error ? (
          <ReadNotice
            error={error}
            subject={t('connectPage.read.subject.insights')}
            onRetry={onRetry}
          />
        ) : loading === false ? null : (
          <div>
            <Skeleton lines={6} label={t('connectPage.insights.waiting')} />
          </div>
        )
      ) : (
        <>
          <InsightLinks />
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
          <PlannedEvents events={planned ?? []} />
        </>
      )}
    </section>
  );
}
