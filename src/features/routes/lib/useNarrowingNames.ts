import { useTranslation } from 'react-i18next';
import { i18n } from '@/i18n';
import { useMetricSystem } from '@/shared/app';
import type { NarrowingControl } from '@/features/routes/components/CatalogueListHeader';
import { narrowingLabel } from './narrowingLabels';
import { narrowingChips } from './routesScreenQuery';

/** The label of each control that is set, for the empty state that names what emptied the list. */
export function useNarrowingNames(
  narrow: NarrowingControl | undefined,
  list: 'sections' | 'routes'
): string[] {
  const { t } = useTranslation();
  const isMetric = useMetricSystem();
  if (!narrow) return [];
  return narrowingChips(narrow.value, list).map((key) =>
    narrowingLabel(t, key, narrow.value, isMetric, i18n.language)
  );
}
