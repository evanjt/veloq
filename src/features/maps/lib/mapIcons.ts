/**
 * Images the map surfaces register with MapLibre.
 *
 * The other icons are inlined as base64, which keeps the page self-contained:
 * a WebView served from a data URL has no origin to resolve a relative asset
 * against.
 */
import type { MapImageSpec, MapUriImageSpec } from '@/features/maps/lib/htmlBuilders';
import {
  BAND_DROP,
  BAND_WIDTH,
  SPARKLE_PATH,
  SPARKLE_SPAN,
  SPARKLES,
  TROPHY_BOX,
  TROPHY_PATH,
} from '@/shared/ui/goldTrophyShape';
// Deep imports: the connect page bundles this module, and the theme index reaches react-native.
import { colorWithOpacity, opacity, trophyMetal } from '@/theme/colors';
import { durationTokens } from '@/theme/tokens.generated';

/** The trophy's drawn side in device pixels, and how many of them make a CSS pixel. */
const TROPHY_SIZE = 96;
const TROPHY_PIXEL_RATIO = 2;

/**
 * The gold trophy, drawn by the page from the shared mark in the theme's metal. The id names the
 * theme, so a theme change registers the other image and the layers point at it.
 */
export function trophyIcon(isDark: boolean): MapImageSpec {
  const { top, bottom } = trophyMetal(isDark);
  return {
    id: trophyIconId(isDark),
    drawn: {
      path: TROPHY_PATH,
      box: TROPHY_BOX,
      top,
      bottom,
      size: TROPHY_SIZE,
      pixelRatio: TROPHY_PIXEL_RATIO,
    },
  };
}

export function trophyIconId(isDark: boolean): string {
  return isDark ? 'trophy-dark' : 'trophy-light';
}

/** How many times the light crosses before the trophy settles on its still gold. */
const SHINE_PASSES = 3;

/**
 * The same trophy with the light playing, a rendered image the page redraws each frame. One image
 * serves every recent marker, so the cost does not grow with their count.
 */
export function shiningTrophyIcon(isDark: boolean): MapImageSpec {
  const still = trophyIcon(isDark);
  if (!('drawn' in still)) throw new Error('the trophy is drawn by the page');
  const { glint } = trophyMetal(isDark);
  return {
    id: shiningTrophyIconId(isDark),
    drawn: {
      ...still.drawn,
      shine: {
        glint,
        glintClear: colorWithOpacity(glint, 0),
        bandOpacity: opacity.strong,
        bandWidth: BAND_WIDTH,
        bandDrop: BAND_DROP,
        sparkles: SPARKLES.map((sparkle) => ({ ...sparkle })),
        sparklePath: SPARKLE_PATH,
        sparkleSpan: SPARKLE_SPAN,
        loopMs: durationTokens['duration-loop'],
        passes: SHINE_PASSES,
      },
    },
  };
}

export function shiningTrophyIconId(isDark: boolean): string {
  return isDark ? 'trophy-shine-dark' : 'trophy-shine-light';
}

/** The trophy a PR marker draws: the shining one for a feature the engine calls recent. */
export function prMarkerIconImage(isDark: boolean): unknown[] {
  return [
    'case',
    ['==', ['get', 'isRecent'], true],
    shiningTrophyIconId(isDark),
    trophyIconId(isDark),
  ];
}

export const SECTION_START_ICON_ID = 'section-start';
export const SECTION_END_ICON_ID = 'section-end';

// A right-pointing triangle and a square, the two shapes the section creation
// markers used to label with as U+25B6 and U+25A0. Those codepoints sit in the
// 9472-9727 glyph range, which the app does not carry: 108 KB to draw two
// shapes, against 1.6 KB as icons. Signed distance fields, so `icon-color`
// tints them the way the glyph's `text-color` did.
const SECTION_START_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAYAAACqaXHeAAACbklEQVR42u2bfW+CQAzGn8k5UNzL9/+WuilK5Nw/vay76AC9lxZp0kCOEPL82itcLwCzzTbbM9vLHfcsABg6AoAFcKbjpAEsAFQASgJQ0HhHAE7k3RQBGABr8hLAqwegZQBUgSgGRr4GsGFeE4yKYCxZVhg2RSyAi3YAK0+8cw7AeK4GRDEw+vUVADUBMP+4eBB9AJYUaR/CG3l1Q6waEEMBcK9J/Dt7IxitIPoAGIqy8xXzNUEoBogVC2IsAN/XBMNoBfEogArAx0DBIkGEAFBRXTAaQYQCsLlREMWDCAWAT4VCE4iQANybwWgCERJARa/F5YOCk4IIDcDVgxCCk4AwEerKKxVEf3nsxo4Pjvdd63JnQAXgc2QUs2VELAD+t4FYEDGmAO8jlA+kc5KpEROAD0ECiKPfvI0NwDVVpIAwAA7UxE0GQAqIhrXyv10mpASQE8SRFXy3j3HIBSAHCOO18EtXD3ICSAViSc9xmze8i91KABAbBFgBdN8KhasHCzy5ScoAeyXK1yLfd80fb2jen8k7cisFQCzhfPxAx9aDkRVACuE+hIaNZcuAlML9qbBn2ZC8BuQSzq8dyG1KABKEZ1sMNUKEZ1kON5KFpwCwkyw8NoCtdOExAbQahMcEsNMgPBaAvRbhMQDYnsInSngMAFtNwkMDOGoTHhrATpvwkAC+NAoPBeBMPXZ1wu8FcGHe3Sh8KoQPBWBZD821kVpa6IB1XNUJHwqAi27xd5Ph1PPpK1r4mAzgLaWCgTHsXJ3wMTXARd3tIXT43WgAyxBVwscAsNRHc+ctJvTLzPzT1B33TOq3udlmm+257Qf0p60O1xLVnAAAAABJRU5ErkJggg==';

const SECTION_END_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAYAAACqaXHeAAAB1UlEQVR42u2bW2vDMAyFz1LT9LKN/P9f6YcubUKT7mEyFX3oxbE7GZ8DJlCK0PkiKxcUgKIoiqpXHy/+vwHg5GhRM4CzHJMCaABsALQCYGUUwCQABgCnZ0C4J4I6ADtZLYC1cQCjAHAAegESDaAR458A9gC2AsAZBXAWAEe1TQ/3KuGRkY0A2AuEnfzmIvpHbl0EwElVaOgJfQyARkq+lTO/UxDWRgGMylPYDu29fuAebA8nZteqGr4EiEUAR7UVBrVdncB4uQJWsjSMLYBvg41wkuOg8g35N0uuAvqSGdYKQGcMgL/J8Skt7eadIfNRSnE560o1nwrAf0LwSwOkvKHpSjOfGsA7IfhUgXLc0nalmM8FICcEnzpgzoeaNnG8IUeSVl9svE0EQAAEQAAEQAAEQAAEQAAEQAAEQAAEQAAEUJtyvhMcagbga64AX/MW8DX3gOLMpwRQpPlUAIo1nwJA0eZfBXBRazJofrrJcTGAWYKG+Vs9hQnYHZMbVb4h/6hJUW16xN+woVN3eVYHJXvJdbyBEVUBg6wjrnOBZ9gfle0l55B/9KxwOOuN2mcDyhiW/lHVEN0EZ1wHjWcJXsq4fC/r7jcD1X8wUf0nMxRFUVTN+gUw3IPArUxECQAAAABJRU5ErkJggg==';

export const SECTION_START_ICON: MapUriImageSpec = {
  id: SECTION_START_ICON_ID,
  uri: `data:image/png;base64,${SECTION_START_BASE64}`,
  sdf: true,
};

export const SECTION_END_ICON: MapUriImageSpec = {
  id: SECTION_END_ICON_ID,
  uri: `data:image/png;base64,${SECTION_END_BASE64}`,
  sdf: true,
};

export const DIRECTION_ICON_ID = 'direction-chevron';

// A chevron pointing along the line, the way a line-placed symbol reads its
// own x axis: from the line's first coordinate towards its last. A signed
// distance field like the endpoint glyphs, so `icon-color` tints it.
const DIRECTION_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAEAAAABACAYAAACqaXHeAAADlklEQVR42tWba67jIAxGvxDoLGFmIbP/hfWSZH5MErmubSBPB8mq2ltV9xxMIMR0AP4C+AXgpUQir0tEEv0cYY5uDgCY5hjnGObIJH6UeBt/q/1uRqFRiKhEIq+WhECCtpEJyEzW2S2XBPQsNAnJkCBlAZTevxK+KEES0CpCygJNQL4B3pQQ539IgtdEJHZdkLKAC5B634WEyMYuheiN60MpCyQBd/a+KoEL0ET0FSIi+T0uwAv8lwRNQIsILqFnAgZn8B8SIhmPS2gigiGCSwhkCswO4VcJUYDvlNCyg0p4kSwA6X23jQuAIaArDJVFxCIBznt/FQAGDuGzGkFUxIt8F08RcHRLeECjApYbFwif0b9NStD5vnMuYaICagEndmMzVi5zk2MBUxQAa+GHhhVeeoqAyehhDt66vE2O4FfWaKQ1hdXAW1d4yRO8JaAGfOvyNjkQMGoCOHie53YJfM8cn+4Y71JnR6GXKbjV63sXOemOlOcdHgV4Ld3PuKNLd8IDiLEB/KxlbbpqvBPw9Y62B/CncBdYk+4tcrpKCXt+U1vHfL32AH7vhPciQYMfhWz4mAazcot71MXuquEgpfwwL/cHYYcrAAjxhCnuDgmTMc5FcE1A50BAq4RpC7gkwAt8i4RJAQ8G+Md1LuL/Q8Q7xvteCRzeBNX2PSPbwPC4hZUM8FDTy9a23pIBcCyASuDPGYqAxj4nAOdb1le0AP3RtxWvi79LCx6Gws6Vtpcp7n0G2M//PcFTCZntUvGYagWFh8HTchgqYmiQMHIBpVIYj/A/ioRB2cdUxVABlgSP8FyCJGIoDJWRC3gavCShSYQkIG64MN4JXxKRLRH8yW5tiZxH+FI2ZGH3a82APRI8wL8LErK296lViNUOB4/wTSIkAbUingCvSVivD1LdT22doGf4agmlqrC4U8Kd8DXDIe8pj4sPgH+XRFg1glvqBJ8A/8MFHF0n6BVelBBwfJ2gZ/ivCDi+TvAx8EsGiHtlxt5aTZ3gE+DXDDireYX/+O5ZdYJLy57hFwFH1wlifg/yuUt4ScARdYIjvsvlXcJjLpc/sk5weXDB32eP8Jiv2EfVCU6k96UjM9kbvCWgtU6QP6/TDk1lT/CSgC11gtJTWu3YXL55ZhCPzW2tE+TFCbUHJ/OGBctp54j31glqz+ito7P5hpnBPDq7tU5Q6/2aw9P5wpmheHhaG+dW3ZBUl/PI4/P/AC+43SI1JcTXAAAAAElFTkSuQmCC';

export const DIRECTION_ICON: MapUriImageSpec = {
  id: DIRECTION_ICON_ID,
  uri: `data:image/png;base64,${DIRECTION_BASE64}`,
  sdf: true,
};
