// The bases the page draws and what each is drawn with: its ground, its palette and its credit.
// Nothing here reaches the basemap styles themselves, so a trace or a control that only needs to
// know the base does not load them.

import {
  BASE_MAP_ATTRIBUTION,
  CREDIT_SEPARATOR,
  MAP_SOURCE_CREDITS,
} from '@/features/maps/lib/mapSourceCredits';

import { mapPalette } from '../theme';

/**
 * The bases the page draws. Satellite is the global imagery alone: the
 * regional providers the phone composes over it are each another host, which
 * the page's content security policy does not name.
 */
export type PageBase = 'light' | 'dark' | 'satellite';

/** The two bases the colour scheme chooses between. */
export type SchemeBase = Exclude<PageBase, 'satellite'>;

/** The base that follows the page's colour scheme. */
export function baseForScheme(dark: boolean): SchemeBase {
  return dark ? 'dark' : 'light';
}

/**
 * The ramps and sport colours the base is drawn with. Satellite takes the dark
 * tokens, as the phone does, since its imagery is dark ground.
 */
export function toneOf(base: PageBase): SchemeBase {
  return base === 'light' ? 'light' : 'dark';
}

/**
 * The ground a base is drawn on before its tiles arrive: the vector base's land, and the dark
 * base's land under the satellite imagery.
 */
export function pageGround(base: PageBase): string {
  return mapPalette(base === 'satellite' ? 'dark' : base).land;
}

/** The line in the map's corner: the base's credit, and the elevation tiles' when terrain is on. */
export function pageAttribution(base: PageBase = 'light', terrain = false): string {
  const credit = base === 'satellite' ? MAP_SOURCE_CREDITS.eox.shortCredit : BASE_MAP_ATTRIBUTION;
  return terrain ? [credit, MAP_SOURCE_CREDITS.terrain.shortCredit].join(CREDIT_SEPARATOR) : credit;
}

/** The heat steps and line colours the base is drawn with, the phone's tokens. */
export function pagePalette(base: PageBase) {
  return mapPalette(base);
}
