// The feed pane's account of a comparison: one row per compared activity, its swatch, name and at
// most three headline figures, and the link that opens the full comparison. The table is the
// compare page's, which has the width for up to ten columns.

import { useTranslation } from 'react-i18next';

import {
  compareColour,
  compareHref,
  compareRows,
  MAX_COMPARED,
  paneFigures,
  type Pass,
} from './compare';
import type { Card, Detail } from './feedReads';

export function CompareSummary(props: {
  cards: Card[];
  details: Readonly<Record<string, Detail | undefined>>;
  dropped: string[];
  passes?: Readonly<Record<string, Pass | undefined>>;
}) {
  const { t } = useTranslation();
  const rows = paneFigures(compareRows(props.cards, props.details, props.passes));
  const href = compareHref(props.cards.map((card) => card.id));
  return (
    <section id="compare">
      <h3 className="panel-title">
        {t('connectPage.compare.heading', { count: props.cards.length })}
      </h3>
      {props.dropped.length ? (
        <p id="compare-note" role="status">
          {t('connectPage.compare.dropped', { names: props.dropped.join(', '), max: MAX_COMPARED })}
        </p>
      ) : null}
      <ul id="compare-pane-list" aria-label={t('connectPage.compare.legend')}>
        {props.cards.map((card, at) => (
          <li key={card.id} data-compared={card.id}>
            <span className={`swatch ${compareColour(at)}`} aria-hidden="true" />
            <a href={`#/activity/${encodeURIComponent(card.id)}`}>{card.name}</a>
            {rows.map((row) =>
              row.cells[at]?.text ? (
                <span key={row.label} data-figure={row.label}>
                  {' · '}
                  {row.cells[at]?.text}
                </span>
              ) : null
            )}
          </li>
        ))}
      </ul>
      {href ? (
        <a className="compare-open" href={href}>
          {t('connectPage.compare.openFull')}
        </a>
      ) : null}
    </section>
  );
}
