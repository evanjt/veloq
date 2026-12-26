import React from 'react';
import { SportIconRow } from '@/shared/ui/SportIconRow';
import type { PrimarySport } from '@/features/fitness/stores';

/** Each sport's cell, in its family's glyph and colour. The ids stay for the Maestro flows. */
const SPORT_CELLS = [
  { family: 'Ride', label: 'filters.cycling', testID: 'fitness-sport-toggle-Cycling' },
  { family: 'Run', label: 'filters.running', testID: 'fitness-sport-toggle-Running' },
  { family: 'Water', label: 'filters.swimming', testID: 'fitness-sport-toggle-Swimming' },
] as const;

const SPORT_OF_FAMILY: Record<string, PrimarySport> = {
  Ride: 'Cycling',
  Run: 'Running',
  Water: 'Swimming',
};
const FAMILY_OF_SPORT: Record<PrimarySport, string> = {
  Cycling: 'Ride',
  Running: 'Run',
  Swimming: 'Water',
};

interface FitnessSportRowProps {
  sportMode: PrimarySport;
  onSportModeChange: (sport: PrimarySport) => void;
}

/**
 * The icon row that picks the fitness sport, naming the chosen one.
 * It carries no outer margin, so the row that holds it sets the spacing.
 */
export const FitnessSportRow = React.memo(function FitnessSportRow({
  sportMode,
  onSportModeChange,
}: FitnessSportRowProps) {
  return (
    <SportIconRow
      named
      cells={SPORT_CELLS}
      selected={new Set([FAMILY_OF_SPORT[sportMode]])}
      onToggle={(family) => onSportModeChange(SPORT_OF_FAMILY[family] ?? sportMode)}
    />
  );
});
