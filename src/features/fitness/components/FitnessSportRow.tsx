import React from 'react';
import { SportIconRow } from '@/shared/ui/SportIconRow';
import {
  PRIMARY_SPORT_FAMILY,
  PRIMARY_SPORT_OF_FAMILY,
  type PrimarySport,
} from '@/features/fitness/stores';

/** Each sport's cell, in its family's glyph and colour. The ids stay for the Maestro flows. */
const SPORT_CELLS = [
  {
    family: 'Ride',
    sport: 'Ride',
    label: 'filters.cycling',
    testID: 'fitness-sport-toggle-Cycling',
  },
  { family: 'Run', sport: 'Run', label: 'filters.running', testID: 'fitness-sport-toggle-Running' },
  {
    family: 'Water',
    sport: 'Swim',
    label: 'filters.swimming',
    testID: 'fitness-sport-toggle-Swimming',
  },
] as const;

interface FitnessSportRowProps {
  sportMode: PrimarySport;
  onSportModeChange: (sport: PrimarySport) => void;
  /** The engine sports the library has ever held; the row offers only these. Every sport when absent. */
  held?: readonly string[];
}

/**
 * The icon row that picks the fitness sport, naming the chosen one.
 * It carries no outer margin, so the row that holds it sets the spacing.
 */
export const FitnessSportRow = React.memo(function FitnessSportRow({
  sportMode,
  onSportModeChange,
  held,
}: FitnessSportRowProps) {
  const cells = held ? SPORT_CELLS.filter((cell) => held.includes(cell.sport)) : SPORT_CELLS;
  return (
    <SportIconRow
      named
      cells={cells}
      selected={new Set([PRIMARY_SPORT_FAMILY[sportMode]])}
      onToggle={(family) => onSportModeChange(PRIMARY_SPORT_OF_FAMILY[family] ?? sportMode)}
    />
  );
});
