// The Compare entry every table that can compare puts first in its bulk bar: a link to the
// compare view, disabled with a hint until enough rows are selected and naming how many it
// takes when more are.

import type { TFunction } from 'i18next';

import type { BulkAction } from './ui/DataTable';

export const COMPARE_MIN = 2;

export function compareAction<Row>(
  t: TFunction,
  options: {
    max: number;
    href: (rows: readonly Row[]) => string | null;
    /** The entry's name where the page compares something else as well; unset, plain Compare. */
    label?: string;
  }
): BulkAction<Row> {
  return {
    key: 'compare',
    label: options.label ?? t('connectPage.compare.open'),
    min: COMPARE_MIN,
    max: options.max,
    href: options.href,
    belowMinHint: t('connectPage.compare.needTwoHint'),
    pastMaxLabel: (used) => t('connectPage.compare.firstN', { count: used }),
  };
}
