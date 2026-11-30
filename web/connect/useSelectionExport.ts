// The bulk actions that export a table's selection as one zip of GPX or FIT. A format the phone
// does not list has no action. The outcome is one toast: the files saved, and the rows with no
// file named, so nothing is dropped silently.

import { useTranslation } from 'react-i18next';

import {
  exportSelection,
  selectionListed,
  type SelectionFormat,
  type SelectionKind,
  type SelectionRow,
} from './selectionExport';
import { useToast } from './ui';
import type { BulkAction } from './ui/DataTable';
import { useQueries } from './useRead';

const FORMATS: readonly SelectionFormat[] = ['gpx', 'fit'];

export function useSelectionExport<Row>(
  kind: SelectionKind,
  rowOf: (row: Row) => SelectionRow
): BulkAction<Row>[] {
  const { t } = useTranslation();
  const toast = useToast();
  const queries = useQueries();
  return FORMATS.filter((format) => selectionListed(queries, kind, format)).map((format) => ({
    key: `export-${format}`,
    label: t(format === 'gpx' ? 'connectPage.routes.exportGpx' : 'connectPage.routes.exportFit'),
    run: (rows) => {
      void exportSelection(queries, kind, format, rows.map(rowOf)).then(({ saved, skipped }) => {
        const names = skipped.join(', ');
        toast(
          saved === 0
            ? t('connectPage.selectionExport.none', { names })
            : skipped.length === 0
              ? t('connectPage.selectionExport.saved', { count: saved })
              : t('connectPage.selectionExport.savedSkipped', { count: saved, names })
        );
      });
    },
  }));
}
