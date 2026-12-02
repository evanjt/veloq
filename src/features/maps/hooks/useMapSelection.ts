/**
 * useMapSelection - the regional map's one held selection.
 *
 * An activity, a section or a route is selected at a time, and the popup for it is the only
 * popup on the map. The transitions live in `lib/mapSelection`; this hook holds the state and
 * reads the per-kind values the map draws from it.
 */

import { useCallback, useState } from 'react';

import { nextMapSelection, withoutKind } from '../lib/mapSelection';
import type { MapSelection, MapSelectionKind, MapTap } from '../lib/mapSelection';
import type { SelectedActivity } from '../components/regional/ActivityPopup';

interface MapSelectionState {
  selection: MapSelection | null;
  /** The activity popup's state while the selection is an activity, otherwise null. */
  selected: SelectedActivity | null;
  /** The section the selection names, otherwise null. */
  selectedSectionId: string | null;
  /** The route the selection names, otherwise null. */
  selectedRouteId: string | null;
  /** Applies a tap: a new thing replaces the selection, bare ground clears it. */
  select: (tap: MapTap) => void;
  /** Clears the selection when it is of this kind, for a layer being hidden. */
  dropSelection: (kind: MapSelectionKind) => void;
}

export function useMapSelection(initial: MapSelection | null = null): MapSelectionState {
  const [selection, setSelection] = useState<MapSelection | null>(initial);
  const select = useCallback(
    (tap: MapTap) => setSelection((current) => nextMapSelection(current, tap)),
    []
  );
  const dropSelection = useCallback(
    (kind: MapSelectionKind) => setSelection((current) => withoutKind(current, kind)),
    []
  );
  return {
    selection,
    selected: selection?.kind === 'activity' ? selection.selected : null,
    selectedSectionId: selection?.kind === 'section' ? selection.sectionId : null,
    selectedRouteId: selection?.kind === 'route' ? selection.routeId : null,
    select,
    dropSelection,
  };
}
