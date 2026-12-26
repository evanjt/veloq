import React from 'react';
import { SportIconRow } from '@/shared/ui/SportIconRow';
import {
  SPORT_FAMILY_LABELS,
  SPORT_FAMILY_ORDER,
  type SportFamily,
} from '@/shared/activity/sportCategories';

interface TrendsSportRowProps {
  /** The families the library holds, in the order the families are drawn. */
  held: readonly SportFamily[];
  /** The families chosen, none meaning every sport. */
  chosen: readonly SportFamily[];
  onToggle: (family: string) => void;
}

/**
 * The icon row that picks the Trends sports: a cell for every family the library holds, any
 * number chosen, none meaning every sport. A chosen family the library no longer holds keeps its
 * cell, so the filter it applies stays in view and can be cleared. It carries no outer margin, so
 * the row that holds it sets the spacing.
 */
export const TrendsSportRow = React.memo(function TrendsSportRow({
  held,
  chosen,
  onToggle,
}: TrendsSportRowProps) {
  const cells = SPORT_FAMILY_ORDER.filter(
    (family) => held.includes(family) || chosen.includes(family)
  ).map((family) => ({
    family,
    label: SPORT_FAMILY_LABELS[family],
    testID: `fitness-sport-toggle-${family}`,
  }));
  if (cells.length === 0) return null;
  return <SportIconRow cells={cells} selected={new Set(chosen)} onToggle={onToggle} />;
});
