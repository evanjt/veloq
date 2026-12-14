/**
 * WCAG 2.2 contrast, measured on the colour that lands on screen rather than on
 * the token. A text colour carrying an alpha, a style `opacity` or a
 * translucent ground is composited first, which is the step a token-only check
 * cannot take.
 */

import { StyleSheet } from 'react-native';

/** WCAG 2.2 AA for body text. */
export const AA_TEXT = 4.5;

function channels(colour: string): [number, number, number, number] {
  const rgba = colour.match(/^rgba?\(([^)]+)\)$/);
  if (rgba) {
    const [r, g, b, a = 1] = rgba[1].split(',').map(Number);
    return [r, g, b, a];
  }
  if (!/^#[0-9A-Fa-f]{6}([0-9A-Fa-f]{2})?$/.test(colour)) {
    throw new Error(`not a measurable colour: ${colour}`);
  }
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(colour.slice(i, i + 2), 16));
  const a = colour.length === 9 ? parseInt(colour.slice(7, 9), 16) / 255 : 1;
  return [r, g, b, a];
}

function luminance(hex: string): number {
  const [r, g, b] = channels(hex)
    .slice(0, 3)
    .map((c) => c / 255)
    .map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** The ratio between two opaque colours, whichever way round. */
export function contrastRatio(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

/**
 * The opaque colour `colour` lands as when drawn at `opacity` over an opaque
 * `ground`. The colour's own alpha and the opacity multiply, as they do on a
 * React Native view.
 */
export function composite(colour: string, ground: string, opacity = 1): string {
  const [r, g, b, a] = channels(colour);
  const base = channels(ground);
  const alpha = a * opacity;
  return (
    '#' +
    [r, g, b]
      .map((c, i) => Math.round(c * alpha + base[i] * (1 - alpha)))
      .map((c) => c.toString(16).padStart(2, '0'))
      .join('')
  );
}

/** The colour a rendered Text draws in, its style's `opacity` folded in, over `ground`. */
export function renderedTextColour(style: unknown, ground: string): string {
  const flat = StyleSheet.flatten(style as never) as { color?: string; opacity?: number };
  if (flat.color === undefined) throw new Error('the text sets no colour');
  return composite(flat.color, ground, flat.opacity ?? 1);
}

function linear(colour: string): [number, number, number] {
  const [r, g, b] = channels(colour).slice(0, 3);
  return [r, g, b].map((c) => {
    const s = c / 255;
    return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
}

function lab(colour: string): [number, number, number] {
  const [r, g, b] = linear(colour);
  const xyz = [
    (0.4124564 * r + 0.3575761 * g + 0.1804375 * b) / 0.95047,
    0.2126729 * r + 0.7151522 * g + 0.072175 * b,
    (0.0193339 * r + 0.119192 * g + 0.9503041 * b) / 1.08883,
  ].map((t) => (t > 216 / 24389 ? Math.cbrt(t) : ((24389 / 27) * t + 16) / 116));
  return [116 * xyz[1] - 16, 500 * (xyz[0] - xyz[1]), 200 * (xyz[1] - xyz[2])];
}

/** CIEDE2000 colour difference between two opaque colours (Sharma, Wu, Dalal 2005). */
export function deltaE2000(a: string, b: string): number {
  const [l1, a1, b1] = lab(a);
  const [l2, a2, b2] = lab(b);
  const rad = Math.PI / 180;
  const deg = (x: number) => (x * 180) / Math.PI;
  const c1 = Math.hypot(a1, b1);
  const c2 = Math.hypot(a2, b2);
  const cBar7 = ((c1 + c2) / 2) ** 7;
  const g = 0.5 * (1 - Math.sqrt(cBar7 / (cBar7 + 25 ** 7)));
  const ap1 = (1 + g) * a1;
  const ap2 = (1 + g) * a2;
  const cp1 = Math.hypot(ap1, b1);
  const cp2 = Math.hypot(ap2, b2);
  const hue = (y: number, x: number) =>
    y === 0 && x === 0 ? 0 : (deg(Math.atan2(y, x)) + 360) % 360;
  const hp1 = hue(b1, ap1);
  const hp2 = hue(b2, ap2);
  const dl = l2 - l1;
  const dc = cp2 - cp1;
  let dh = 0;
  if (cp1 * cp2 !== 0) {
    dh = hp2 - hp1;
    if (dh > 180) dh -= 360;
    else if (dh < -180) dh += 360;
  }
  const dH = 2 * Math.sqrt(cp1 * cp2) * Math.sin((dh * rad) / 2);
  const lBar = (l1 + l2) / 2;
  const cBar = (cp1 + cp2) / 2;
  let hBar = hp1 + hp2;
  if (cp1 * cp2 !== 0) {
    hBar =
      Math.abs(hp1 - hp2) <= 180 ? hBar / 2 : hp1 + hp2 < 360 ? (hBar + 360) / 2 : (hBar - 360) / 2;
  }
  const t =
    1 -
    0.17 * Math.cos((hBar - 30) * rad) +
    0.24 * Math.cos(2 * hBar * rad) +
    0.32 * Math.cos((3 * hBar + 6) * rad) -
    0.2 * Math.cos((4 * hBar - 63) * rad);
  const sl = 1 + (0.015 * (lBar - 50) ** 2) / Math.sqrt(20 + (lBar - 50) ** 2);
  const sc = 1 + 0.045 * cBar;
  const sh = 1 + 0.015 * cBar * t;
  const rt =
    -2 *
    Math.sqrt(cBar ** 7 / (cBar ** 7 + 25 ** 7)) *
    Math.sin(60 * Math.exp(-(((hBar - 275) / 25) ** 2)) * rad);
  return Math.sqrt((dl / sl) ** 2 + (dc / sc) ** 2 + (dH / sh) ** 2 + rt * (dc / sc) * (dH / sh));
}

/** OKLCH lightness (0 to 1) and chroma of an opaque colour. */
export function oklch(colour: string): { l: number; c: number } {
  const [r, g, b] = linear(colour);
  const l = Math.cbrt(0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b);
  const m = Math.cbrt(0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b);
  const s = Math.cbrt(0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b);
  const lightness = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
  const a = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const bb = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  return { l: lightness, c: Math.hypot(a, bb) };
}
