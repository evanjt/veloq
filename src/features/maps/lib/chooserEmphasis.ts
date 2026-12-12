import { useMemo } from 'react';
import { create } from 'zustand';

import type { MapPalette } from '@/theme';
import { EMPTY_FEATURE_COLLECTION, type LngLat } from './coordinates';
import type { MapLayerSpec } from './htmlBuilders/mapSurface';

/** The opacity a section outside the chooser's candidates is drawn at while the chooser is open. */
const DIMMED_OPACITY = 0.2;
/** Line widths while the chooser is open: the pressed candidate, another candidate, any other section. */
const PRESSED_WIDTH = 6;
const CANDIDATE_WIDTH = 4;
const OTHER_WIDTH = 2;

/** The paint a section line layer takes while the section chooser is open over it. */
export interface ChooserEmphasis {
  opacity: unknown;
  width: unknown;
}

/**
 * How the section lines are drawn while the chooser lists `candidateIds`: a candidate at full
 * strength, any other section dimmed, and the `pressedId` candidate wider so that two candidates
 * sharing one of the palette's hues still read apart. Null for no candidates, where the layer keeps
 * its own paint. The layer changes through these paint expressions and stays mounted.
 */
export function chooserEmphasis(
  candidateIds: readonly string[],
  pressedId: string | null
): ChooserEmphasis | null {
  if (candidateIds.length === 0) return null;
  const isCandidate = ['in', ['get', 'id'], ['literal', [...candidateIds]]];
  return {
    opacity: ['case', isCandidate, 1, DIMMED_OPACITY],
    width: [
      'case',
      ...(pressedId === null ? [] : [['==', ['get', 'id'], pressedId], PRESSED_WIDTH]),
      isCandidate,
      CANDIDATE_WIDTH,
      OTHER_WIDTH,
    ],
  };
}

interface ChooserEmphasisState {
  candidateIds: readonly string[];
  pressedId: string | null;
  /** The map point the chooser was opened at, or null while no chooser is open. */
  tap: LngLat | null;
  show: (candidateIds: readonly string[], tap: LngLat) => void;
  press: (pressedId: string | null) => void;
  clear: () => void;
}

/**
 * The candidates the open chooser lists, which the maps under it read to draw `chooserEmphasis`,
 * and the point it was opened at, which they read to draw `chooserTapLayer`.
 */
export const useChooserEmphasis = create<ChooserEmphasisState>((set) => ({
  candidateIds: [],
  pressedId: null,
  tap: null,
  show: (candidateIds, tap) => set({ candidateIds, pressedId: null, tap }),
  press: (pressedId) => set({ pressedId }),
  clear: () => set({ candidateIds: [], pressedId: null, tap: null }),
}));

/** The emphasis the open chooser asks of the section lines, null while none is open. */
export function useSectionChooserEmphasis(): ChooserEmphasis | null {
  const candidateIds = useChooserEmphasis((state) => state.candidateIds);
  const pressedId = useChooserEmphasis((state) => state.pressedId);
  return useMemo(() => chooserEmphasis(candidateIds, pressedId), [candidateIds, pressedId]);
}

/** The source the tap point's dot is drawn from, declared under this id by each map that draws it. */
export const CHOOSER_TAP_SOURCE_ID = 'chooser-tap';
const CHOOSER_TAP_LAYER_ID = 'chooser-tap-dot';

/** The source data for the tap point: one point while a tap is held, else the empty collection. */
export function chooserTapData(tap: LngLat | null): GeoJSON.FeatureCollection {
  if (tap === null) return EMPTY_FEATURE_COLLECTION;
  return {
    type: 'FeatureCollection',
    features: [{ type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: tap } }],
  };
}

/**
 * The dot at the tap point, drawn on the chooser's source. Visible only while a tap is held: the
 * source stays mounted either way and the layer is toggled, never mounted or removed.
 */
export function chooserTapLayer(
  tap: LngLat | null,
  palette: MapPalette,
  scale: number
): MapLayerSpec {
  return {
    id: CHOOSER_TAP_LAYER_ID,
    type: 'circle',
    source: CHOOSER_TAP_SOURCE_ID,
    paint: {
      'circle-color': palette.ink,
      'circle-radius': 5 * scale,
      'circle-stroke-width': 2 * scale,
      'circle-stroke-color': palette.casing,
    },
    visible: tap !== null,
  };
}

/** The tap point the open chooser was opened at, or null while none is open. */
export function useChooserTap(): LngLat | null {
  return useChooserEmphasis((state) => state.tap);
}
