import { useState } from 'react';
import { basemapStore } from 'veloqrs';

/**
 * Whether regional imagery is sharp at the point a map opens on, for a map that is not about
 * one activity. It is asked once, of the first centre the map has, and not again as the
 * athlete pans, so the drawn style does not change under their hands. `undefined` until a
 * centre is known and when the engine has no verdict.
 */
export function useOpenImagerySharp(centre: [number, number] | null): boolean | undefined {
  const [open, setOpen] = useState<{ sharp: boolean | undefined } | null>(null);
  if (open) return open.sharp;
  if (!centre) return undefined;
  const sharp = basemapStore().regionalImageryCoversPoint(centre[0], centre[1]);
  setOpen({ sharp });
  return sharp;
}
