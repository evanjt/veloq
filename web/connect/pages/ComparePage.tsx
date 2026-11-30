// The compare view: two to ten activities, attempts or passes named by the
// address, their tracks overlaid on one map, one series on shared axes and the
// figures in one table with the best of each row marked.

import { useTranslation } from 'react-i18next';

import { CompareFigures, useCompareReads } from '../CompareFigures';
import { CompareOverlay } from '../CompareOverlay';
import {
  compareOverflow,
  compareSet,
  compareTracks,
  readElapsed,
  readIds,
  type Pass,
} from '../compare';
import { clock } from '../format';
import { queryValue } from '../router';
import { ReadNotice } from '../shell/StatePanes';
import { Card, CardHeader, EmptyState } from '../ui';
import { ExerciseComparePage } from './ExerciseComparePage';
import { SectionComparePage } from './SectionComparePage';
import type { PageProps } from './types';

export function ComparePage(props: PageProps) {
  const kind = queryValue(props.route, 'kind');
  if (kind === 'sections') return <SectionComparePage {...props} />;
  if (kind === 'exercises') return <ExerciseComparePage {...props} />;
  return <ActivityComparePage {...props} />;
}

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
  const passes: Record<string, Pass> = {};
  wanted.forEach((id, at) => {
    const seconds = elapsed[at];
    if (seconds != null) passes[id] = { elapsed: seconds };
  });

  if (set.length < 2) {
    return (
      <section id="compare-page">
        <EmptyState title={t('connectPage.compare.needTwo')} />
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
      <ul id="compare-swatches" aria-label={t('connectPage.compare.legend')}>
        {set.map((entry, at) => (
          <li key={entry.id} data-compared={entry.id}>
            <span className={`swatch ${entry.colour}`} aria-hidden="true" />
            {reads.cards.find((card) => card.id === entry.id)?.name ?? entry.id}
            {elapsed[at] != null ? ` · ${clock(elapsed[at])}` : ''}
          </li>
        ))}
      </ul>
      {reads.error ? <ReadNotice error={reads.error} /> : null}
      <div id="compare-grid">
        <Card label={t('connectPage.compare.map')}>
          <CardHeader title={t('connectPage.compare.map')} />
          <div id="compare-map">
            <CompareOverlay tracks={compareTracks(set, reads.tracks)} />
          </div>
        </Card>
        <CompareFigures set={set} reads={reads} passes={passes} />
      </div>
    </section>
  );
}
