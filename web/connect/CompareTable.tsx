// The compare table: one row per compared activity in its compare colour, a column per figure,
// the best value in each column marked.

import { useTranslation } from 'react-i18next';

import { compareColour, compareRows, MAX_COMPARED, type Pass } from './compare';
import type { Card, Detail } from './feedReads';
import { dayTextOf } from './format';
import { useTableLabels } from './tableLabels';
import { DataTable, type Column } from './ui';

type Compared = { card: Card; at: number };

/** One row per compared activity, the best value in each figure's column marked. */
export function CompareTable(props: {
  cards: Card[];
  details: Readonly<Record<string, Detail | undefined>>;
  dropped: string[];
  passes?: Readonly<Record<string, Pass | undefined>>;
  /** The table's heading; the feed's pane gives the count in its own words. */
  heading?: boolean;
}) {
  const { t } = useTranslation();
  const labels = useTableLabels();
  const figures = compareRows(props.cards, props.details, props.passes);
  const rows: Compared[] = props.cards.map((card, at) => ({ card, at }));
  const columns: Column<Compared>[] = [
    {
      key: 'activity',
      header: t('connectPage.compare.activity'),
      clip: true,
      primary: true,
      cellProps: (row) => ({ className: `compare-${compareColour(row.at)}`, title: row.card.name }),
      cell: (row) => <a href={`#/activity/${encodeURIComponent(row.card.id)}`}>{row.card.name}</a>,
    },
    {
      key: 'date',
      header: t('connectPage.columns.date'),
      cell: (row) => (row.card.startDateLocal ? dayTextOf(row.card.startDateLocal) : null),
    },
    ...figures.map((figure) => ({
      key: figure.label,
      header: t(figure.label),
      numeric: true,
      cellProps: (row: Compared) => ({ 'data-best': figure.cells[row.at]?.best }),
      cell: (row: Compared) => figure.cells[row.at]?.text,
    })),
  ];
  return (
    <section id="compare">
      {props.heading === false ? null : (
        <h3 className="panel-title">
          {t('connectPage.compare.heading', { count: props.cards.length })}
        </h3>
      )}
      {props.dropped.length ? (
        <p id="compare-note" role="status">
          {t('connectPage.compare.dropped', { names: props.dropped.join(', '), max: MAX_COMPARED })}
        </p>
      ) : null}
      <div id="compare-table">
        <DataTable
          label={t('connectPage.compare.heading', { count: props.cards.length })}
          tableId="compare"
          labels={labels}
          bar="selection"
          columns={columns}
          rows={rows}
          rowKey={(row) => row.card.id}
        />
      </div>
    </section>
  );
}
