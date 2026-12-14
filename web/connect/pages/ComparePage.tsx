// The compare view: two to ten activities, attempts or passes named by the
// address, as chips with the Add menu and Export on one row, their tracks
// overlaid on one map, one series on shared axes and the figures in one table
// with the best of each column marked.

import { useTranslation } from 'react-i18next';

import { CompareAdd } from '../CompareAdd';
import { feedPageAsk } from '../feedReads';
import { CompareFigures, missingNote, useCompareLanes, useCompareReads } from '../CompareFigures';
import { CompareExport, CompareLegend } from '../CompareLegend';
import {
  compareOverflow,
  compareSet,
  compareViewQuery,
  readCompareView,
  type CompareView,
  readElapsed,
  MAX_COMPARED,
  readIds,
  withAdded,
  withoutCompared,
  writeIds,
  type Pass,
} from '../compare';
import { attemptTime } from '../format';
import { CompareMap } from '../map/CompareMap';
import { FEED, queryValue, replaceRoute, withQuery, write } from '../router';
import { useQueries, useRead } from '../useRead';
import { useState } from 'react';
import { ReadNotice } from '../shell/StatePanes';
import { Card, EmptyState, LinkButton, PageHeader } from '../ui';
import { SavedViews } from '../ViewsControl';
import { ExerciseComparePage } from './ExerciseComparePage';
import { SectionComparePage } from './SectionComparePage';
import type { PageProps } from './types';

export function ComparePage(props: PageProps) {
  const kind = queryValue(props.route, 'kind');
  return (
    <>
      <PageHeader views={<SavedViews route={props.route} />} />
      {kind === 'sections' ? (
        <SectionComparePage {...props} />
      ) : kind === 'exercises' ? (
        <ExerciseComparePage {...props} />
      ) : (
        <ActivityComparePage {...props} />
      )}
    </>
  );
}

/** The legend's detail: the pass time and what the lanes lack, joined; nothing when neither. */
const legendDetail = (...parts: (string | null)[]) => {
  const text = parts.filter(Boolean).join(' · ');
  return text ? { detail: text } : {};
};

function ActivityComparePage({ route }: PageProps) {
  const { t } = useTranslation();
  const named = readIds(queryValue(route, 'ids'));
  const overflow = compareOverflow(
    (queryValue(route, 'ids') ?? '').split(',').filter((part) => part !== '')
  );
  const ids = named;
  const set = compareSet(ids);
  const wanted = set.map((entry) => entry.id);
  const elapsed = readElapsed(queryValue(route, 'elapsed'), wanted.length);

  const reads = useCompareReads(wanted);
  const queries = useQueries();
  const [lit, setLit] = useState<string | null>(null);
  const view = readCompareView(
    queryValue(route, 'axis'),
    queryValue(route, 'series'),
    queryValue(route, 'tab'),
    queryValue(route, 'curve')
  );
  const lanes = useCompareLanes(set, view);
  const chooseView = (next: CompareView) => replaceRoute(withQuery(route, compareViewQuery(next)));
  const passes: Record<string, Pass> = {};
  wanted.forEach((id, at) => {
    const seconds = elapsed[at];
    if (seconds != null) passes[id] = { elapsed: seconds };
  });

  const remove = (id: string) => {
    const next = withoutCompared(wanted, elapsed, id);
    const times = next.elapsed.some((value) => value != null)
      ? next.elapsed.map((value) => (value == null ? '' : String(value))).join(',')
      : null;
    replaceRoute(withQuery(route, { ids: writeIds(next.ids), elapsed: times }));
  };
  const [needle, setNeedle] = useState('');
  const matches = useRead('feed.page', feedPageAsk({ families: [], needle: needle.trim() }, 0));
  const add = (id: string) =>
    replaceRoute(withQuery(route, { ids: writeIds(withAdded(wanted, id, MAX_COMPARED)) }));
  const nameOf = (id: string) => reads.cards.find((card) => card.id === id)?.name ?? id;

  if (set.length < 2) {
    return (
      <section id="compare-page">
        <EmptyState
          title={t('connectPage.compare.needTwo')}
          action={
            <LinkButton href={write(FEED)}>{t('connectPage.compare.chooseActivities')}</LinkButton>
          }
        />
        <CompareAdd
          label={t('connectPage.compare.add')}
          needle={needle}
          onNeedle={setNeedle}
          candidates={(matches.data?.cards ?? []).map((card) => ({ id: card.id, name: card.name }))}
          taken={wanted}
          max={MAX_COMPARED}
          onAdd={add}
        />
      </section>
    );
  }

  return (
    <section id="compare-page">
      {overflow.length ? (
        <p id="compare-note" role="status">
          {t('connectPage.compare.dropped', { names: overflow.join(', '), max: set.length })}
        </p>
      ) : null}
      <div id="compare-bar">
        <CompareLegend
          entries={set.map((entry, at) => ({
            id: entry.id,
            name: nameOf(entry.id),
            colour: entry.colour,
            href: write({ screen: 'activity', id: entry.id, query: [] }),
            ...legendDetail(
              elapsed[at] != null ? attemptTime(elapsed[at]) : null,
              missingNote(t, lanes.placed?.missing[entry.id])
            ),
          }))}
          lit={lit}
          onLit={setLit}
          onRemove={remove}
        />
        <CompareAdd
          label={t('connectPage.compare.add')}
          menu={{ trigger: t('connectPage.compare.addMenu') }}
          needle={needle}
          onNeedle={setNeedle}
          candidates={(matches.data?.cards ?? []).map((card) => ({ id: card.id, name: card.name }))}
          taken={wanted}
          max={MAX_COMPARED}
          onAdd={add}
        />
        <span className="compare-bar-end">
          <CompareExport
            kind="activity"
            rows={set.map((entry) => ({ id: entry.id, label: nameOf(entry.id) }))}
          />
        </span>
      </div>
      {reads.error ? (
        <ReadNotice
          error={reads.error}
          subject={t('connectPage.compare.title')}
          onRetry={reads.retry}
        />
      ) : null}
      <div id="compare-grid">
        <Card>
          <div id="compare-map">
            <CompareMap
              queries={queries}
              compare={set}
              tracks={reads.tracks}
              lit={lit}
              onLit={setLit}
            />
          </div>
        </Card>
        <CompareFigures
          set={set}
          reads={reads}
          lanes={lanes}
          passes={passes}
          view={view}
          onView={chooseView}
          lit={lit}
          onLit={setLit}
        />
      </div>
    </section>
  );
}
