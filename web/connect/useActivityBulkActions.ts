// The bulk actions every table of activities offers over its selection: Compare, Hide from the
// heatmap, Show on the heatmap and the exports. One list, so the Activities table and the map's
// list act the same way on the same rows.

import { useTranslation } from 'react-i18next';

import { compareAction } from './compareAction';
import { compareHref, MAX_COMPARED } from './compare';
import { openLabelDialog } from './labelTarget';
import { labelLimitReached, MAX_LABEL_ACTIVITIES } from './labelMenu';
import { useEdit } from './useEdit';
import { useSelectionExport } from './useSelectionExport';
import { useToast } from './ui';
import type { BulkAction } from './ui/DataTable';

export type ActivityBulkOptions<Row> = {
  idOf: (row: Row) => string;
  nameOf: (row: Row) => string;
  /** The labels a row carries; absent when the rows do not say, and the menu then only adds. */
  labelsOf?: (row: Row) => readonly string[];
  /**
   * What Compare does past the most it holds: take the first rows (the default), or stay off
   * with its reason beside it.
   */
  past?: 'first' | 'refuse';
};

export function useActivityBulkActions<Row>(options: ActivityBulkOptions<Row>): BulkAction<Row>[] {
  const { t } = useTranslation();
  const editor = useEdit();
  const toast = useToast();
  const { idOf, nameOf, labelsOf } = options;
  const exports = useSelectionExport<Row>('activity', (row) => ({
    id: idOf(row),
    label: nameOf(row),
  }));
  const disabledReason = editor.blocked ? t(editor.blocked) : undefined;
  const heatmap = (key: string, label: string, hidden: boolean): BulkAction<Row> => ({
    key,
    disabledReason,
    label,
    run: (chosen) =>
      void editor.run({ kind: 'heatmapMany', activityIds: chosen.map(idOf), hidden }),
  });
  const label: BulkAction<Row> = {
    key: 'label',
    disabledReason,
    label: t('connectPage.labels.action'),
    run: (chosen) => {
      if (labelLimitReached(chosen.length)) {
        toast(t('connectPage.labels.limit', { count: MAX_LABEL_ACTIVITIES }), undefined, 'error');
        return;
      }
      openLabelDialog({
        ids: chosen.map(idOf),
        carried: labelsOf ? chosen.map(labelsOf) : null,
      });
    },
  };
  const compare = compareAction<Row>(t, {
    max: MAX_COMPARED,
    href: (chosen) => compareHref(chosen.map(idOf)),
  });
  return [
    options.past === 'refuse'
      ? {
          key: compare.key,
          label: compare.label,
          min: compare.min as number,
          href: compare.href as NonNullable<typeof compare.href>,
          belowMinHint: compare.belowMinHint as string,
          refuse: (rows) =>
            rows.length > MAX_COMPARED
              ? t('connectPage.explore.compareLimit', { max: MAX_COMPARED })
              : null,
        }
      : compare,
    heatmap('hideFromHeatmap', t('connectPage.activity.hideFromHeatmap'), true),
    heatmap('showOnHeatmap', t('connectPage.activity.showOnHeatmap'), false),
    label,
    ...exports,
  ];
}
