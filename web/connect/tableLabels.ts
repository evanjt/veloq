// The words every connect table shows around its rows, translated.

import { useTranslation } from 'react-i18next';

import type { TableLabels } from './ui/DataTable';

// What a table's rows are, so its count names them: a route's rows are activities and a
// section's rows are traversals. Any other table counts plain rows.
const COUNT_KEYS = {
  rows: 'connectPage.table.count',
  activities: 'maps.activitiesCount',
  traversals: 'sections.traversalsCount',
} as const;

export function useTableLabels(noun: keyof typeof COUNT_KEYS = 'rows'): TableLabels {
  const { t } = useTranslation();
  return {
    count: (rows) => t(COUNT_KEYS[noun], { count: rows }),
    selected: (count) => t('connectPage.table.selected', { count }),
    clearSelection: t('connectPage.table.clearSelection'),
    selectAll: t('connectPage.table.selectAll'),
    selectedOfMatching: (selected, matched) =>
      t('connectPage.table.selectedOfMatching', { selected, matched }),
    selectMatching: (matched) => t('connectPage.table.selectMatching', { matched }),
    allMatchingSelected: (matched) => t('connectPage.table.allMatchingSelected', { matched }),
    actionOnMatching: (action, matched) =>
      t('connectPage.table.actionOnMatching', { action, matched }),
    columns: t('connectPage.table.columns'),
    resizeColumn: (column) => t('connectPage.table.resizeColumn', { column }),
    selectRow: (name) => t('connectPage.table.selectRow', { name }),
    rowMenu: t('connectPage.table.rowMenu'),
    rowOpen: t('connectPage.table.rowOpen'),
    rowCopyLink: t('connectPage.table.rowCopyLink'),
    rowMore: (name) => t('connectPage.table.rowMore', { name }),
    saveCsv: t('connectPage.table.saveCsv'),
    more: t('connectPage.table.more'),
  };
}
