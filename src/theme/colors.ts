/**
 * Veloq Premium Color Palette
 *
 * Primary: Blue (mode-aware) - everyday interactions, the icon's hue
 * Accent: Gold - achievements, celebrations, PRs only
 * Secondary: Blue - charts, data visualization
 *
 * Aesthetic: Premium/Luxury, Whoop-inspired, Dark-mode-first
 */

import appColours from './appColours.json';
import { colourTokens, roleColours, type ColourToken } from './colourTokens.generated';
import { opacityTokens } from './tokens.generated';

/**
 * Creates a color with opacity from a hex color
 */
export function colorWithOpacity(hex: string, opacity: number): string {
  const cleanHex = hex.replace('#', '');
  const r = parseInt(cleanHex.substring(0, 2), 16);
  const g = parseInt(cleanHex.substring(2, 4), 16);
  const b = parseInt(cleanHex.substring(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${opacity})`;
}

/**
 * The colour `t` of the way from one six-digit hex colour to another, as hex. A
 * `t` past 1 carries on beyond `to`, each channel clamped to 0 to 255.
 */
export function mixColour(from: string, to: string, t: number): string {
  const a = parseInt(from.replace('#', ''), 16);
  const b = parseInt(to.replace('#', ''), 16);
  const channel = (shift: number) => {
    const low = (a >> shift) & 0xff;
    const high = (b >> shift) & 0xff;
    return Math.max(0, Math.min(255, Math.round(low + (high - low) * t)))
      .toString(16)
      .padStart(2, '0');
  };
  return `#${channel(16)}${channel(8)}${channel(0)}`;
}

// =============================================================================
// FIXED INK
// =============================================================================

// White and black, for surfaces that are not the theme's: text on a coloured
// chip, a casing under a map line, a gradient built from one at an opacity.
// Reach for a semantic token first; this is the escape hatch, not the default.
export const ink = {
  white: '#FFFFFF',
  black: '#000000',
} as const;

// =============================================================================
// BRAND SIGNATURE COLORS
// =============================================================================

// The steps of the token file's blue and gold ramps the palette is built on.
// The app colour and the light primary are also drawn by native code before any
// JavaScript runs, so the same generator writes them to appColours.json, which
// app.config.js and the icon generator read.
const step = colourTokens.light;
export const brand = {
  // The action blue (buttons, links, selected and on states). White reads
  // 6.03:1 on blue600 and 4.93:1 on blue550, so a filled control is labelled
  // in white in both themes. blue550 is the dark theme's step: it holds 3:1
  // as a mark on the dark surfaces, where blue600 does not.
  blue600: step['blue-600'],
  blue550: step['blue-550'],
  blue700: step['blue-700'],

  // Gold - Accent (achievements, PRs, celebrations ONLY)
  gold: step['gold-400'],
  goldLight: step['gold-300'],
  goldDark: step['gold-500'],

  // Blue - Secondary (charts, data visualization). blueLight is also the
  // dark theme's link step.
  blue: step['blue-400'],
  blueLight: step['blue-300'],
  blueDark: step['blue-500'],
} as const;

// Colours native code also draws, read from the same file. `notificationAccent`
// is the LED colour an Android notification channel asks for.
export const nativeColours = {
  notificationAccent: appColours.notificationAccent,
} as const;

type Tokens = Readonly<Record<ColourToken, string>>;

function sequentialSteps(t: Tokens) {
  return [
    t['data-seq-1'],
    t['data-seq-2'],
    t['data-seq-3'],
    t['data-seq-4'],
    t['data-seq-5'],
  ] as const;
}

// Sequential magnitude, five steps, least first: heatmaps, intensity, density
// and the body diagram's weighted-set volume. Light runs light to dark, dark
// runs dark to light, so the most is always the step furthest from the page.
export const sequentialRamp = {
  light: sequentialSteps(colourTokens.light),
  dark: sequentialSteps(colourTokens.dark),
} as const;

function divergingSteps(t: Tokens) {
  return {
    cool: [t['data-div-cool-1'], t['data-div-cool-2'], t['data-div-cool-3']] as const,
    mid: t['data-div-mid'],
    warm: [t['data-div-warm-1'], t['data-div-warm-2'], t['data-div-warm-3']] as const,
  };
}

// Diverging around a baseline: three steps each side, nearest the midpoint
// first, with a grey midpoint for no change. Cool is below the baseline
// (faster, downhill, under target) and warm above it (slower, uphill, over).
export const divergingRamp = {
  light: divergingSteps(colourTokens.light),
  dark: divergingSteps(colourTokens.dark),
} as const;

// A section's two directions, cool forward against warm reverse so the pair
// survives colour blindness. A chart mark or a cue arrow takes one, always
// beside the direction's word or arrow.
export const directionPair = {
  light: {
    forward: colourTokens.light['direction-forward'],
    reverse: colourTokens.light['direction-reverse'],
  },
  dark: {
    forward: colourTokens.dark['direction-forward'],
    reverse: colourTokens.dark['direction-reverse'],
  },
} as const;

/** The sport families, named as the engine's family table names them. */
export type SportFamilyName = 'Ride' | 'Winter' | 'Run' | 'Water' | 'Foot' | 'Strength' | 'Other';

function sportFamilySteps(t: Tokens): Record<SportFamilyName, readonly [string, ...string[]]> {
  return {
    Ride: [t['sport-ride'], t['sport-ride-2'], t['sport-ride-3']],
    Winter: [t['sport-winter'], t['sport-winter-2'], t['sport-winter-3']],
    Run: [t['sport-run'], t['sport-run-2'], t['sport-run-3']],
    Water: [t['sport-water'], t['sport-water-2'], t['sport-water-3']],
    Foot: [t['sport-foot'], t['sport-foot-2'], t['sport-foot-3']],
    Strength: [t['sport-strength'], t['sport-strength-2'], t['sport-strength-3']],
    Other: [t['sport-other']],
  };
}

// Each sport family's colour, then its second and third fixed sub-shades, in
// the stack order the families are always drawn in. A mark, an edge or a line
// takes one; a label never sits on one, and Other is grey with no sub-shades.
export const sportFamilyColours = {
  light: sportFamilySteps(colourTokens.light),
  dark: sportFamilySteps(colourTokens.dark),
} as const;

/** Every name the storage bar's key can print. A key, never a literal. */
export type StorageLabelKey =
  | 'settings.storageOriginals'
  | 'settings.storageWorkingData'
  | 'settings.storageHeatmap'
  | 'settings.storageVector'
  | 'settings.storageGround'
  | 'settings.storagePreviews'
  | 'settings.storageBackups'
  | 'settings.storageOther';

function storageHues(t: Tokens): Record<StorageLabelKey, string> {
  return {
    'settings.storageOriginals': t['storage-originals'],
    'settings.storageWorkingData': t['storage-database'],
    'settings.storageHeatmap': t['storage-heatmap'],
    'settings.storageVector': t['storage-vector'],
    'settings.storageGround': t['storage-ground'],
    'settings.storagePreviews': t['storage-previews'],
    'settings.storageBackups': t['storage-backups'],
    'settings.storageOther': t['storage-other'],
  };
}

// Each storage category's own hue, kept wherever the category is drawn: the
// breakdown bar and its key. Other is grey because it is the remainder of the
// app's total, not a category. The hues are marks on the card surface and take
// no label.
export const storagePalette = {
  light: storageHues(colourTokens.light),
  dark: storageHues(colourTokens.dark),
} as const;

// =============================================================================
// SECTION OVERLAY PALETTE
// =============================================================================

// Five outlined hues for telling overlapping sections apart on the map, the
// list disc and the badge. A section's slot is a stable hash of its id, so a
// re-ordered list leaves each its hue. The hue is the same on every base and
// in both themes; each clears 3:1 against every base's edge, which the line
// is outlined in.
export const sectionPalette = [
  colourTokens.light['section-1'],
  colourTokens.light['section-2'],
  colourTokens.light['section-3'],
  colourTokens.light['section-4'],
  colourTokens.light['section-5'],
] as const;

// A separate warm/purple family so routes stay visually distinct from sections
// even when overlapping on the same map. Like sections, a route's colour is a
// hash of its id, so a regroup that reorders the routes leaves each its colour.
// The engine writes that hash on each route line as `palette`. Each clears
// 3:1 at the line's 0.8 opacity over every base's edge, which the line sits on.
export const routePalette = [
  '#9E8CFF',
  '#D17CFF',
  '#F570E8',
  '#C5A0FF',
  '#E57CFF',
  '#B388FF',
  '#EA80FC',
  '#FF80E0',
] as const;

function idHash(id: string): number {
  let hash = 0;
  for (let i = 0; i < id.length; i++) {
    hash = (hash << 5) - hash + id.charCodeAt(i);
    hash |= 0;
  }
  return Math.abs(hash);
}

export function sectionPaletteIndex(sectionId: string): number {
  return idHash(sectionId) % sectionPalette.length;
}

// The same for a route line: its `palette` property is the engine's hash of
// the route id, reduced here so the palette's length stays a theme fact.
export function routePaletteExpression(): unknown {
  const branches: unknown[] = [];
  routePalette.forEach((color, i) => {
    branches.push(i, color);
  });
  return ['match', ['%', ['get', 'palette'], routePalette.length], ...branches, routePalette[0]];
}

// =============================================================================
// MAP LAYER COLORS
// =============================================================================

// Colours for MapLibre layer paint, shared by every map surface. They are
// theme-independent on purpose: a route has to read against light, dark and
// satellite basemaps, so it carries its own contrast rather than following the
// app theme. Semi-transparent entries are rgba because MapLibre paint takes a
// colour string, not a colour plus a separate opacity.
export const mapLayerColors = {
  /** Start and end markers: a track's endpoints and the section creation handles. */
  startSolid: 'rgba(34,197,94,0.9)',
  endSolid: 'rgba(239,68,68,0.9)',
  /** The one selected trace among many. */
  highlight: '#00E5FF',
  /** A saved route drawn behind the activity that matched it. */
  routeOverlay: '#9C27B0',
  /** Personal record. Gold is reserved for achievements. */
  personalRecord: '#D4AF37',
  /** Section boundary ticks, drawn as a dark casing under white marks. */
  boundaryCasing: '#000000',
  /** Live section creation line. */
  sectionCreation: '#22C55E',
  /** Context track shown beyond a section while its bounds are being expanded. */
  extension: '#FF6B00',
  /** The export privacy home and the radius trimmed around it. */
  homeRadius: brand.blue600,
  homeRadiusFill: 'rgba(47,102,153,0.18)',
  /** Ground of the combined satellite basemap, shown where no tile has drawn yet. */
  basemapBackground: '#0a1628',
} as const;

// =============================================================================
// LIGHT MODE COLORS
// =============================================================================

export const colors = {
  // The keys that read a role from the colour token file, per colourRoles.json.
  ...roleColours.light,

  // Chart accent colors
  chartPurple: '#A855F7',
  chartCyan: '#06B6D4',
  chartPink: '#EC4899',
  chartAmber: '#F59E0B',
  // Mark grade. The chart tones above are fills and lines, where the mark on
  // top carries the contrast. Where the mark itself is the carrier, the ring
  // round the best dot, the emerald fill `run` measures 2.28:1 on white, under
  // the 3:1 a graphical object owes. Same hue, lifted.
  chartGreenMark: '#15803D',
  // The rest of the series hues that reach a text style, same rule and same
  // method. Worst of the three light surfaces: chartPinkText 5.43:1,
  // chartPurpleText 6.28:1, fitnessBlueText 5.30:1, fatiguePurpleText 6.33:1.
  // The fills they darken are 3.17, 3.56, 2.66 and 4.33, and text has no
  // 1.4.11 exemption.
  chartPinkText: '#BE185D',
  chartPurpleText: '#7E22CE',
  fitnessBlueText: '#0F62C4',
  fatiguePurpleText: '#8E24AA',

  // Wellness metric colors
  // The two wellness hues as text, for the value and label beside a sparkline
  // drawn in them. Worst light surface: chartHrvText 5.43:1, chartRhrText 5.82:1.
  chartHrvText: '#BE185D',
  chartRhrText: '#B91C1C',
  // The same amber as text: the estimated-FTP headline reads in it, and
  // `chartFtp` is 1.61:1 on white. 4.91:1 on the worst light surface.
  chartFtpText: '#8B6200',
  // The grey rule a curve chart draws its threshold on: FTP, critical speed and
  // critical swim speed each mark one, and none of them is a theme colour.
  chartGuideLine: '#969696',

  // Form zone chart, drawn over opaque zone fills so these stay solid
  chartFormLine: '#333333',

  // Form zone text. The zone fills, which read the diverging ramp, are bands
  // and sparkline runs, grounds that 1.4.11 exempts at 3:1; a form number or a zone name drawn in one is text and
  // holds 4.5:1 on every light surface, which none of the fills reach.
  // `formOptimalText` also carries the efficiency headline and effort count,
  // which sit on an 18% tint of the fill, so it is the darkest of the five.
  // The five keep the fills' order, optimal darker than fresh.
  formTransitionText: '#1565C0',
  formFreshText: '#2E7D32',
  formGreyZoneText: '#616161',
  formOptimalText: '#1B5E20',
  formHighRiskText: '#C62828',

  // Mark-grade tones. The palette has three families: text at 4.5:1, a mark
  // at 3:1, a ground at no bar. These are the mark tones for hues whose fill
  // token sits under 3:1 on the light theme, so a border, a legend swatch or
  // a bar that is the only carrier of its meaning has one to take. Each holds
  // 3:1 against all three surfaces of both themes, which is why they are one
  // set rather than a light and a dark pair.
  markCyan: '#0891B2',
} as const;

// =============================================================================
// CHART STREAM COLORS
// =============================================================================

function streamSteps(t: Tokens) {
  return {
    power: t['stream-power'],
    heartrate: t['stream-heartrate'],
    cadence: t['stream-cadence'],
    // Speed and pace are one measurement, so they are one colour.
    speed: t['stream-speed'],
    pace: t['stream-speed'],
    gap: t['stream-gap'],
    wbal: t['stream-wbal'],
    // Elevation and temperature are context, grey rather than a hue. The line
    // carries the 3:1; an area under it takes `contextFill`.
    elevation: t['stream-context-line'],
    temp: t['stream-context-line'],
    contextFill: t['stream-context'],
    // Grade is signed: uphill on the warm arm of the diverging ramp, downhill
    // on the cool arm. Its key and line take the uphill step.
    grade: t['data-div-warm-2'],
    gradeUp: t['data-div-warm-2'],
    gradeDown: t['data-div-cool-2'],
    // Distance and time are axes rather than streams, drawn as context.
    distance: t['stream-context-line'],
    time: t['stream-context-line'],
  };
}

// One colour per activity data stream, per theme. The six identity streams,
// power, heart rate, cadence, speed, GAP and W'bal, are set apart from each
// other in that chip order, so any two of them can share a canvas.
export const chartStreamColors = {
  light: streamSteps(colourTokens.light),
  dark: streamSteps(colourTokens.dark),
} as const;

export type ChartStream = keyof (typeof chartStreamColors)['light'];

/** The colour a stream is drawn and keyed in, in the theme it is drawn on. */
export function chartStreamColour(stream: ChartStream, isDark: boolean): string {
  return chartStreamColors[isDark ? 'dark' : 'light'][stream];
}

// The ink a section's index number prints over its disc of section colour, one
// per palette slot. The disc carries the hue the map draws the section in, and
// the hue does not change with the theme, so neither does the ink. Every slot's
// ink token is neutral-900, which clears 4.5:1 on its hue where white does not.
export const sectionPaletteInk: readonly ('light' | 'dark')[] = sectionPalette.map(() => 'dark');

const sectionInkTokens = [
  colourTokens.light['section-1-ink'],
  colourTokens.light['section-2-ink'],
  colourTokens.light['section-3-ink'],
  colourTokens.light['section-4-ink'],
  colourTokens.light['section-5-ink'],
] as const;

/** The ink colour a section's index number takes on its palette slot. */
export function sectionNumberInk(slot: number): string {
  return sectionInkTokens[slot] ?? sectionInkTokens[0];
}

// A list row's swipe actions: each fill with the ink its label and icon take.
// The action sits behind the row in both themes, so the pair does not change
// with the theme. White on the error red is 3.76:1, so the destructive action
// takes the deep red; the amber and green keep their hue and take dark ink.
export const swipeAction = {
  destructive: { bg: colors.dangerFill, text: colors.textOnFill },
  hide: { bg: colors.warningFill, text: colors.textOnBright },
  restore: { bg: colors.successFill, text: colors.textOnBright },
} as const;

// Static thumbnails for the map style picker. Each is the style's own land,
// water and road tint, so a viewer recognises the style without the app having
// to run three live maps to draw three 70px circles. The light and dark ones are
// the base's own ground tokens, which the basemap itself paints with.
const baseGround = (base: 'light' | 'dark') => {
  const tokens = colourTokens.light as Record<string, string>;
  return {
    land: tokens[`map-${base}-land`],
    water: tokens[`map-${base}-water`],
    road: tokens[`map-${base}-road`],
  };
};

export const mapStylePreview = {
  light: baseGround('light'),
  dark: baseGround('dark'),
  satellite: { land: '#2F5E3A', water: '#1B4A63', road: '#C9BFA5' },
} as const;

// Verdict ladder: the one palette a good, caution or bad judgement is drawn
// from. Each rung is text or an icon, so every token clears 4.5:1 against every
// surface of its own theme, not only against white and #18181B: a verdict is
// drawn on cards, and a card is `backgroundAlt` in light and `surfaceCard` in
// dark, both further from the text tone than those two. The three polarity
// rungs run monotone in luminance and hold at least 1.4:1 between adjacent
// steps, measured 1.41:1 light and 1.53:1 dark. That is consistency, not
// greyscale readability: no five colours inside the readable band reach the
// 3:1 a verdict would need to be legible without hue. Neutral is grey so it
// can never read as a polarity, and record is gold and off the chain. The
// record light tone darkens brand.goldDark, which is only 2.87:1 on white.
export const verdict = {
  negative: { light: '#7F1D1D', dark: '#F25C5C' },
  caution: { light: '#92400E', dark: '#F59E0B' },
  positive: { light: '#15803D', dark: '#86EFAC' },
  neutral: { light: '#52525B', dark: '#A1A1AA' },
  record: { light: '#806A22', dark: brand.goldLight },
} as const;

export type VerdictRung = keyof typeof verdict;

export function verdictColor(rung: VerdictRung, isDark: boolean): string {
  return isDark ? verdict[rung].dark : verdict[rung].light;
}

/** The metal of the gold trophy: its gradient ends and the glint that sweeps across it. */
export function trophyMetal(isDark: boolean): { top: string; bottom: string; glint: string } {
  const record = verdictColor('record', isDark);
  return {
    top: record,
    bottom: isDark ? brand.gold : record,
    glint: isDark ? ink.white : brand.goldLight,
  };
}

// A chip wants a translucent fill behind the rung's text, which the ladder has
// no tone for. Rather than a second set of hues, which is the split this
// replaces, the fill is the rung itself at two alpha steps: 0x18 for a chip
// and 0x26 for the denser progression card. The text on it stays `verdictColor`, so a chip is one hue at two
// weights and the ladder still decides which hue.
export function verdictFill(rung: VerdictRung, isDark: boolean, strong = false): string {
  return `${verdictColor(rung, isDark)}${strong ? '26' : '18'}`;
}

// What an insight's icon is drawn from. A polarity is a ladder rung; `info`
// and `opportunity` are not judgements, so the ladder has no rung for them and
// they take the link and warning text roles.
export type InsightTone = VerdictRung | 'info' | 'opportunity';

export function insightToneColor(tone: InsightTone, isDark: boolean): string {
  if (tone === 'info') return (isDark ? roleColours.dark : roleColours.light).actionLink;
  if (tone === 'opportunity') return (isDark ? roleColours.dark : roleColours.light).warningText;
  return verdictColor(tone, isDark);
}

// The style guide's `record` role, on every recording surface: the record
// button, the live dot, the widgets, the Live Activity and the notifications.
// Blue stays the action colour, so record is never action-primary. The export
// keeps the name `recording` because `record` is already the insight tone for a
// personal record, in gold. Both tones carry the white glyph at AA text, light
// 6.22:1 and dark 4.93:1, and hold the graphical-object bar on every surface of
// their own theme, the worst light 5.60:1 and the worst dark 3.17:1. Dark is the
// lighter tone, the same way round as every other pair here.
export const recording = {
  light: '#C1121F',
  dark: '#D1352F',
} as const;

// The activity heatmap's five levels: no activity on the neutral fill, then
// the first four steps of the sequential ramp.
export const contributionRamp = {
  light: [colourTokens.light['fill-neutral'], ...sequentialRamp.light.slice(0, 4)],
  dark: [colourTokens.dark['fill-neutral'], ...sequentialRamp.dark.slice(0, 4)],
} as const;

// The ground of the chosen period behind the activity heatmap. Dark takes a
// stronger step, where the empty level is close to a faint one.
export const contributionTint = {
  light: colourTokens.light['data-period-tint'],
  dark: colourTokens.dark['data-period-tint'],
} as const;

// Muscle body diagram, per mode. Untrained muscles take the neutral fill with a
// track outline, so none is told from a little by its edge rather than by being
// darker than every step. Trained muscles take the five sequential steps, and the
// selected one is outlined in the primary text colour.
function bodyDiagramRoles(t: Tokens) {
  return {
    untrained: t['fill-neutral'],
    untrainedStroke: t.track,
    steps: sequentialSteps(t),
    // A primary muscle and an assisting one, wherever strength marks the two
    // apart: the feed card's figures, a muscle's dot, the loupe's ring.
    primary: t['data-seq-4'],
    secondary: t['data-seq-2'],
    selectedStroke: t['text-primary'],
  } as const;
}

export const bodyDiagram = {
  light: bodyDiagramRoles(colourTokens.light),
  dark: bodyDiagramRoles(colourTokens.dark),
} as const;

// The one-frame Skia warmup surface. Primaries on purpose: it compiles the
// shaders and is never seen.
export const shaderWarmup = {
  area: '#FF0000',
  line: '#888888',
  rect: '#333333',
  shadow: '#000000',
  dot: '#0000FF',
} as const;

// The loupe's crosshair on the strength body diagram, fixed in both modes so
// it reads over any muscle fill. The clip under it is the theme's raised surface.
export const loupeChrome = {
  crosshairDot: '#1A1A1A',
  crosshairRing: '#FFFFFF',
} as const;

// =============================================================================
// DARK MODE COLORS (Whoop-inspired)
// =============================================================================

export const darkColors = {
  // The keys that read a role from the colour token file, per colourRoles.json.
  ...roleColours.dark,

  // Mark grade, the dark half of the pair in `colors`. A near-black surface
  // wants the light tone where white wants the deep one, so a mark that reads
  // one token in both themes is the same defect the other way round.
  chartGreenMark: '#86EFAC',

  // Secondary - Blue (charts, data)
  secondary: brand.blue, // Full blue for dark mode

  // Chart colors for dark mode (optimised for visibility)
  chartPurple: '#C084FC', // Custom tag ground
  chartForm: brand.blueLight, // Brighter blue for TSB (neutral, zone-based at runtime)

  // Wellness metric colors for dark mode (one Tailwind step lighter)
  // On the dark surfaces both fills already clear 4.5:1, 5.91:1 and 5.65:1 on
  // the worst, so the text tone is the fill.
  chartHrvText: '#F472B6',
  chartRhrText: '#F87171',
  chartGuideLine: '#969696',

  // Form zone chart line for dark mode
  chartFormLine: '#FFFFFF',

  // Text variants of the series hues, the dark counterparts of the light ones.
  // On a near-black ground the fill itself already clears 4.5:1 for these,
  // so the token is the fill and the pair still exists: a caller reads one
  // name in both themes. Worst of the three dark surfaces:
  // chartGoldText 7.44:1, chartFtpText 8.71:1, formOptimalText 6.62:1.
  chartFtpText: '#FFB300',
  // The B950 half of the pair. On the dark surfaces the fitness blue already
  // carries at 5.91:1 and is its own text tone; pink, purple and the fatigue
  // purple do not (4.43, 3.95 and 3.25) and take a lighter step, 5.91:1,
  // 5.92:1 and 6.55:1 on the worst of the three.
  chartPinkText: '#F472B6',
  chartPurpleText: '#C084FC',
  fitnessBlueText: '#42A5F5',
  fatiguePurpleText: '#CE93D8',
  // The rest of the form zone text family. Same story: four of the five
  // are the fill, and the red is the one that does not carry, 4.49:1 on the
  // raised surface, so it takes the lighter tone the dark palette uses for error.
  formTransitionText: '#64B5F6',
  formFreshText: '#81C784',
  formGreyZoneText: '#9E9E9E',
  formOptimalText: '#66BB6A',
  formHighRiskText: '#F87171',
} as const;

// =============================================================================
// OPACITY SCALE
// =============================================================================

// The one alpha ladder. A tint, a state and a press each read a step, and no
// other alpha is drawn. The four tints wash a colour over a ground, faintest
// first.
export const opacity = {
  tint1: opacityTokens['opacity-tint-1'],
  tint2: opacityTokens['opacity-tint-2'],
  tint3: opacityTokens['opacity-tint-3'],
  tint4: opacityTokens['opacity-tint-4'],
  // A chip or row that is out of play but still part of the layout, drawn fainter than disabled,
  // and a held render while its data refetches.
  dim: opacityTokens['opacity-dim'],
  // A control that refuses the press, drawn at this opacity on top of reporting itself disabled.
  disabled: opacityTokens['opacity-disabled'],
  // How far a press fades on iOS. Android draws the ripple instead.
  pressed: opacityTokens['opacity-pressed'],
  // A dense wash over a busy ground: secondary text on a map, the dark end of a scrim.
  strong: opacityTokens['opacity-strong'],
  // A wash that reads as nearly opaque.
  solid: opacityTokens['opacity-solid'],
  // A surface that stays drawn while it is not seen.
  liveHidden: opacityTokens['opacity-live-hidden'],
  // Light mode overlays (black with opacity)
  overlay: {
    subtle: 'rgba(0, 0, 0, 0.03)',
    light: 'rgba(0, 0, 0, 0.05)',
    medium: 'rgba(0, 0, 0, 0.1)',
    scrim: 'rgba(0, 0, 0, 0.4)',
    heavy: 'rgba(0, 0, 0, 0.5)',
    full: 'rgba(0, 0, 0, 0.65)',
  },
  // Dark mode overlays (white with opacity)
  overlayDark: {
    subtle: 'rgba(255, 255, 255, 0.03)',
    light: 'rgba(255, 255, 255, 0.05)',
    medium: 'rgba(255, 255, 255, 0.1)',
    heavy: 'rgba(255, 255, 255, 0.15)',
  },
} as const;

// =============================================================================
// TRAINING ZONE COLORS
// =============================================================================

/** The seven zone steps of one theme's token set, zone 1 first. */
function zoneSteps(t: Tokens) {
  return {
    zone1: t['zone-1'],
    zone2: t['zone-2'],
    zone3: t['zone-3'],
    zone4: t['zone-4'],
    zone5: t['zone-5'],
    zone6: t['zone-6'],
    zone7: t['zone-7'],
  } as const;
}

/**
 * The zone ladder as a fill on a light ground, held to 3:1 on every light
 * surface. It is never set as text: a zone's name and value are primary text
 * beside a zone dot or on a zone tint.
 */
export const zoneColorsLight = zoneSteps(colourTokens.light);

/** The zone ladder as a fill on a dark ground, held to 3:1 on every dark surface. */
export const zoneColorsDark = zoneSteps(colourTokens.dark);
