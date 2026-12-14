// The reads and timers the map screen keeps beside its camera: one read of the query layer, the
// heatmap pass's progress, the search draft and what lies under a clicked point. Each holds its
// own state, so the screen takes the results and nothing else of them.

import { useEffect, useRef, useState } from 'react';

import type { QueryClient } from '../query';
import type { Methods } from '../schema';
import { useRead as useQueryRead } from '../useRead';
import { underPointAsk, type UnderPointAnswer, type UnderPointKind } from './underPoint';
import type { MapState } from './view';

const PROGRESS_POLL_MS = 5000;
/** How long typing pauses before the search is asked of the phone. */
const SEARCH_PAUSE_MS = 250;

/** One read of the query layer, null until it answers and when the phone does not list it. */
export function useMapRead<T>(method: keyof Methods, params: object, listed: boolean): T | null {
  const read = useQueryRead(method, listed ? (params as never) : null);
  return (read.data as T | undefined) ?? null;
}

/**
 * A number that moves each time the heatmap pass's progress changes after the first answer. The
 * tiles are drawn while the pass runs, so the source is asked again as its progress moves and once
 * more when it stops.
 */
export function useHeatmapVersion(queries: QueryClient, listed: boolean): number {
  const [version, setVersion] = useState(0);
  const lastProgress = useRef('');
  useEffect(() => {
    if (!listed) return undefined;
    const poll = () =>
      queries
        .ask('heatmap.progress', { unused: null })
        .then(({ processed, total }) => {
          const key = `${processed}/${total}`;
          if (lastProgress.current !== '' && key !== lastProgress.current) {
            setVersion((held) => held + 1);
          }
          lastProgress.current = key;
        })
        .catch(() => undefined);
    void poll();
    const timer = setInterval(poll, PROGRESS_POLL_MS);
    return () => clearInterval(timer);
  }, [queries, listed]);
  return version;
}

/**
 * The search field's draft, committed to the address once typing pauses. A search the address
 * changes under the field (back, a link) replaces the draft.
 */
export function useSearchDraft(
  state: MapState,
  commit: (next: MapState) => void
): [needle: string, setNeedle: (needle: string) => void] {
  const [needle, setNeedle] = useState(state.needle);
  useEffect(() => {
    if (needle === state.needle) return undefined;
    const timer = setTimeout(() => commit({ ...state, needle }), SEARCH_PAUSE_MS);
    return () => clearTimeout(timer);
  }, [needle, state, commit]);
  const [seenNeedle, setSeenNeedle] = useState(state.needle);
  if (seenNeedle !== state.needle) {
    setSeenNeedle(state.needle);
    setNeedle(state.needle);
  }
  return [needle, setNeedle];
}

/**
 * What lies under a clicked point is the engine's answer at the camera's whole zoom; a phone that
 * does not offer it leaves the point selected with no list. The zoom is the one the camera was at
 * when the point was clicked, so panning afterwards asks nothing new.
 */
export function useUnderPoint(args: {
  /** The clicked point, or null when the selection is not a point. */
  at: [number, number] | null;
  selected: string | null;
  /** The zoom the address holds, used until a click records the camera's own. */
  addressZoom: number;
  listed: boolean;
}) {
  const [kind, setKind] = useState<UnderPointKind>('all');
  const [clickZoom, setClickZoom] = useState<{ selected: string; zoom: number } | null>(null);
  const ask =
    args.at !== null
      ? underPointAsk(
          args.at,
          clickZoom?.selected === args.selected ? clickZoom.zoom : args.addressZoom
        )
      : null;
  const answer = useMapRead<UnderPointAnswer>(
    'heatmap.underPoint',
    ask ?? {},
    args.listed && ask !== null
  );
  return { kind, setKind, setClickZoom, ask, answer };
}
