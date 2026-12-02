// The compare table: one column per compared activity, a row per figure, the
// best value in each row marked.

import { useTranslation } from 'react-i18next';

import { compareColour, compareRows, MAX_COMPARED, type Pass } from './compare';
import type { Card, Detail } from './feedReads';
import { useTableLabels } from './tableLabels';
import { DataTable, type Column } from './ui';

/** One column per compared activity, the best value in each row marked. */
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
  const rows = compareRows(props.cards, props.details, props.passes);
  const columns: Column<(typeof rows)[number]>[] = [
    {
      key: 'fact',
      header: '',
      label: t('connectPage.compare.fact'),
      cellProps: () => ({ 'data-fact': true }),
      cell: (row) => t(row.label),
    },
    ...props.cards.map((card, at) => ({
      key: card.id,
      header: <a href={`#/activity/${encodeURIComponent(card.id)}`}>{card.name}</a>,
      label: card.name,
      clip: true,
      headerClass: `compare-${compareColour(at)}`,
      cellProps: (row: (typeof rows)[number]) => ({ 'data-best': row.cells[at]?.best }),
      cell: (row: (typeof rows)[number]) => row.cells[at]?.text,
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
          columns={columns}
          rows={rows}
          rowKey={(row) => row.label}
        />
      </div>
    </section>
  );
}
