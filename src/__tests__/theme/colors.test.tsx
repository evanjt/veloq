import { filterChip, sportMarkColour } from '@/features/maps/lib/activityCategories';
import * as sportCategories from '@/shared/activity/sportCategories';
import {
  SPORT_FAMILY_ORDER,
  SPORT_FAMILY_ICONS,
  SPORT_FAMILY_LABELS,
  SPORT_FAMILY_MEMBERS,
  getActivityCategory,
  isSportFamily,
  sportMarkColour as sportMarkColourSportCategories,
} from '@/shared/activity/sportCategories';
import * as theme from '@/theme';
import {
  colors,
  darkColors,
  bodyDiagram,
  colourTokens,
  sequentialRamp,
  themePalette,
  nativeColours,
  sectionPalette,
  sectionPaletteInk,
  sportFamilyColours,
  storagePalette,
  zoneColorsLight,
  zoneColorsDark,
  brand,
  chartStreamColors,
  recording,
  lightTheme as lightThemeTextContrast,
  darkTheme as darkThemeTextContrast,
  chartStreamColour,
  contributionRamp,
  directionPair,
  divergingRamp,
  colorWithOpacity,
  verdict,
  verdictColor,
  verdictFill,
  insightToneColor,
  mapLayerColors,
  mapPalette,
  type MapBase,
} from '@/theme';
import {
  contrastRatio as contrastRatioBodyDiagramColours,
  contrastRatio as contrastRatioDataColourTokens,
  deltaE2000,
  oklch,
} from '../__shared__/contrast';
import * as palette from '@/theme/colors';
import {
  colors as colorsSportCategories,
  darkColors as darkColorsSportCategories,
} from '@/theme/colors';
import { GROUP_KINDS, GROUP_UNDER_BAR, type PairSpec } from '../__shared__/groupKinds';
import { MD3DarkTheme, MD3LightTheme } from 'react-native-paper';
import { darkTheme, lightTheme } from '@/theme/index';
import { md3DarkScheme, md3LightScheme } from '@/theme/md3Scheme';
import * as sportPreference from '@/features/fitness/stores/SportPreferenceStore';
import {
  SPORT_FAMILY_MEMBERS as SPORT_FAMILY_MEMBERSSportColourOwner,
  SPORT_FAMILY_MEMBERS as SPORT_FAMILY_MEMBERSSportMarkContrast,
} from '@/shared/native/sportTaxonomy.generated';
import { FORM_ZONE_COLORS, formZoneColor, type FormZone } from '@/features/fitness/lib/fitness';
import { widgetPalette, widgetRecord } from '@/shared/theme/widgetTheme';
import {
  BRAND_FAMILIES,
  FAMILY_BARS,
  FAMILY_EXEMPTIONS,
  TOKEN_FAMILIES,
  TINT_GROUNDS,
  TOKEN_GROUNDS,
  UNDER_BAR,
} from '@/theme/tokenFamilies';
import { renderHook } from '@testing-library/react-native';
import { summaryFormZoneColor, summarySeriesColor } from '@/features/home/lib/summaryMetricColour';
import { useChartColors } from '@/shared/charts';
import { settleVariants, useVariant } from '../__shared__/moduleVariants';
import { uploadStatusTone } from '@/features/recording/lib/uploadStatusTone';
import type { RecordingUploadStatus } from '@/types';
import { generateSectionTrendInsights } from '@/features/insights/generators/sectionTrend';
import type { SectionTrendData } from '@/features/insights/types';
import { rowTrendColor, rowTrendIcon } from '@/features/insights/lib/rowTrend';
import { buildPreviewLayers } from '@/features/routes/components/preview/previewMapLayerSpecs';
import { homeRadiusLayers } from '@/features/maps/lib/homeRadiusLayers';
import { groupingLayerPaint } from '@/features/routes/lib/groupingLegend';

jest.mock('@/shared/app/ThemeProvider', () =>
  require('../__shared__/moduleVariants').variants(
    '@/shared/app/ThemeProvider',
    [
      () => jest.requireActual('@/shared/app/ThemeProvider'),
      () => ({
        ...jest.requireActual('@/shared/app/ThemeProvider'),
        useResolvedColorScheme: () => mockScheme,
      }),
    ],
    1
  )
);

jest.mock('veloqrs', () =>
  require('../__shared__/moduleVariants').variants(
    'veloqrs',
    [
      () => require('../__shared__/veloqrsStub').withOverrides(),
      () => require('../__shared__/veloqrsStub'),
    ],
    1
  )
);

jest.mock('@/shared/app', () =>
  require('../__shared__/moduleVariants').variants(
    '@/shared/app',
    [() => jest.requireActual('@/shared/app'), () => ({ useTheme: () => ({ isDark: false }) })],
    1
  )
);

const BARS = { text: 4.5, mark: 3 } as const;

const VERDICT_TOKENS = [
  'successText',
  'successFill',
  'warningText',
  'warningFill',
  'errorText',
  'dangerFill',
  'actionLink',
] as const;

function relativeLuminance(hex: string): number {
  const channels = [1, 3, 5]
    .map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
}

function contrastRatio(a: string, b: string): number {
  const [hi, lo] = [relativeLuminance(a), relativeLuminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

const THEMES = ['light', 'dark'] as const;

function channels(hex: string): [number, number, number] {
  const srgb = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const linear = srgb.map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return [linear[0], linear[1], linear[2]];
}

function contrastRatioControlRoles(a: string, b: string): number {
  const lum = (hex: string) => {
    const [r, g, b] = channels(hex);
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

const THEMESControlRoles = {
  light: {
    palette: colors as Record<string, string>,
    surfaces: ['surfacePage', 'surface', 'surfaceRaised', 'surfaceInput'],
  },
  dark: {
    palette: darkColors as Record<string, string>,
    surfaces: ['surfacePage', 'surface', 'surfaceRaised', 'surfaceInput'],
  },
} as const;

const MARK_ROLES = ['controlOn', 'focusRing', 'controlBoundary'] as const;

const LIGHT_SURFACES = [
  palette.colors.surfacePage,
  palette.colors.surface,
  palette.colors.surfaceRaised,
];

const DARK_SURFACES = [
  palette.darkColors.surface,
  palette.darkColors.surfaceRaised,
  palette.darkColors.surfaceRaised,
];

function relativeLuminanceGroupContrast(hex: string): number {
  const [r, g, b] = channels(hex);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrastRatioGroupContrast(a: string, b: string): number {
  const [hi, lo] = [relativeLuminanceGroupContrast(a), relativeLuminanceGroupContrast(b)].sort(
    (x, y) => y - x
  );
  return (hi + 0.05) / (lo + 0.05);
}

function over(fill: string, ground: string): string {
  if (fill.length !== 9) return fill;
  const alpha = parseInt(fill.slice(7, 9), 16) / 255;
  const mix = (i: number) => {
    const f = parseInt(fill.slice(i, i + 2), 16);
    const g = parseInt(ground.slice(i, i + 2), 16);
    return Math.round(f * alpha + g * (1 - alpha))
      .toString(16)
      .toUpperCase()
      .padStart(2, '0');
  };
  return `#${mix(1)}${mix(3)}${mix(5)}`;
}

function tone(group: string, path: string): string {
  const [from, rest] = path.startsWith('..')
    ? [path.slice(2).split('.')[0], path.slice(2).split('.').slice(1).join('.')]
    : [group, path];
  let node: unknown = (palette as Record<string, unknown>)[from];
  for (const key of rest.split('.')) {
    node = (node as Record<string, unknown>)[key];
  }
  if (typeof node !== 'string') {
    throw new Error(`${from}.${rest} is not a colour`);
  }
  return node;
}

function hexes(node: unknown, out: string[] = []): string[] {
  if (typeof node === 'string') {
    if (/^#[0-9A-Fa-f]{6,8}$/.test(node)) out.push(node.toUpperCase());
    return out;
  }
  if (Array.isArray(node) || (node && typeof node === 'object')) {
    for (const value of Object.values(node as Record<string, unknown>)) hexes(value, out);
  }
  return out;
}

const NOT_A_GROUP = new Set([
  'colors',
  'darkColors',
  'verdictColor',
  'verdictFill',
  'insightToneColor',
  'colorWithOpacity',
  'sectionPaletteIndex',
  'routePaletteExpression',
]);

const EXPORTED = Object.keys(palette).filter((name) => {
  if (NOT_A_GROUP.has(name)) return false;
  const value = (palette as Record<string, unknown>)[name];
  if (typeof value === 'function') return false;
  return hexes(value).length > 0 || (value !== null && typeof value === 'object');
});

const PAIRS: [string, PairSpec][] = Object.entries(GROUP_KINDS).flatMap(([name, spec]) =>
  (spec.pairs ?? []).map((pair) => [name, pair] as [string, PairSpec])
);

function pairRatio(group: string, pair: PairSpec, path: string): number {
  const foreground = tone(group, path);
  if (pair.ground === 'surface') {
    const grounds = path.endsWith('.dark') ? DARK_SURFACES : LIGHT_SURFACES;
    return Math.min(...grounds.map((surface) => contrastRatioGroupContrast(foreground, surface)));
  }
  // A translucent ground is composited over the lightest surface it can sit on,
  // which is the worst case for a dark foreground.
  const settled = over(tone(group, pair.ground), LIGHT_SURFACES[0]);
  return contrastRatioGroupContrast(over(foreground, settled), settled);
}

const MARKS: [string, string, 'light' | 'dark' | 'both'][] = Object.entries(GROUP_KINDS).flatMap(
  ([name, spec]) =>
    (spec.marks ?? []).flatMap((mark) =>
      mark.paths.map(
        (path) => [name, path, mark.theme] as [string, string, 'light' | 'dark' | 'both']
      )
    )
);

const SERIES = Object.entries(GROUP_KINDS)
  .filter(([, spec]) => spec.kind === 'series')
  .map(([name]) => name);

const AA_TEXT = 4.5;

function luminance(hex: string): number {
  const linear = [1, 3, 5].map((i) => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2];
}

function contrastRatioMapToolBarHintContrast(a: string, b: string): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

type Rgba = [number, number, number, number];

function parse(value: string): Rgba {
  if (value === 'transparent') return [0, 0, 0, 0];
  const hex = value.match(/^#([0-9a-f]{6})$/i);
  if (hex) {
    const n = parseInt(hex[1], 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255, 1];
  }
  const fn = value.match(/^rgba?\(([^)]+)\)$/);
  if (fn) {
    const [r, g, b, a = 1] = fn[1].split(',').map((part) => Number(part.trim()));
    return [r, g, b, a];
  }
  throw new Error(`unparsed colour ${value}`);
}

function flatten(colors: object, prefix = ''): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(colors)) {
    if (typeof value === 'string') out[`${prefix}${key}`] = value;
    else Object.assign(out, flatten(value as object, `${prefix}${key}.`));
  }
  return out;
}

function isAchromatic(value: string): boolean {
  const [r, g, b, a] = parse(value);
  return a === 0 || (r === g && g === b && (r === 0 || r === 255));
}

const same = (a: string, b: string) => JSON.stringify(parse(a)) === JSON.stringify(parse(b));

const THEMESMd3Scheme = [
  ['light', lightTheme.colors, MD3LightTheme.colors],
  ['dark', darkTheme.colors, MD3DarkTheme.colors],
] as const;

type Rgb = [number, number, number];

function rgb(hex: string): Rgb {
  const clean = hex.replace('#', '');
  return [0, 2, 4].map((i) => parseInt(clean.slice(i, i + 2), 16)) as Rgb;
}

function luminancePrimaryFillInk(hex: string): number {
  const [r, g, b] = rgb(hex).map((c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrast(a: string, b: string): number {
  const [hi, lo] = [luminancePrimaryFillInk(a), luminancePrimaryFillInk(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

function hue(hex: string): number {
  const [r, g, b] = rgb(hex).map((c) => c / 255);
  const max = Math.max(r, g, b);
  const d = max - Math.min(r, g, b);
  if (d === 0) return 0;
  const h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return (h * 60 + 360) % 360;
}

const isTeal = (hex: string) => hue(hex) >= 155 && hue(hex) <= 190;

const THEMESPrimaryFillInk = [
  {
    name: 'light',
    palette: colors,
    paper: md3LightScheme,
    surfaces: [colors.surface, colors.surfacePage, colors.surfaceInput],
  },
  {
    name: 'dark',
    palette: darkColors,
    paper: md3DarkScheme,
    surfaces: [
      darkColors.surfacePage,
      darkColors.surface,
      darkColors.surfaceRaised,
      darkColors.surfaceRaised,
    ],
  },
] as const;

const SLOTS = [1, 2, 3, 4, 5];

function luminanceSectionPalette(hex: string): number {
  const [r = 0, g = 0, b = 0] = [1, 3, 5]
    .map((at) => parseInt(hex.slice(at, at + 2), 16) / 255)
    .map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrastSectionPalette(a: string, b: string): number {
  const [hi = 0, lo = 0] = [luminanceSectionPalette(a), luminanceSectionPalette(b)].sort(
    (x, y) => y - x
  );
  return (hi + 0.05) / (lo + 0.05);
}

const RETIRED_PALETTE_KEYS = [
  'ride',
  'run',
  'swim',
  'walk',
  'hike',
  'workout',
  'rideText',
  'runText',
  'swimText',
  'walkChipFill',
  'workoutChipFill',
];

function relativeLuminanceSportCategories(hex: string): number {
  const [r, g, b] = [1, 3, 5]
    .map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrastRatioSportCategories(a: string, b: string): number {
  const [hi, lo] = [relativeLuminanceSportCategories(a), relativeLuminanceSportCategories(b)].sort(
    (x, y) => y - x
  );
  return (hi + 0.05) / (lo + 0.05);
}

const SURFACES = {
  light: {
    surface: colorsSportCategories.surface,
    surfacePage: colorsSportCategories.surfacePage,
    surfaceInput: colorsSportCategories.surfaceInput,
  },
  dark: {
    surface: darkColorsSportCategories.surface,
    surfaceRaised: darkColorsSportCategories.surfaceRaised,
    surfacePage: darkColorsSportCategories.surfacePage,
    surfaceInput: darkColorsSportCategories.surfaceInput,
  },
} as const;

const KNOWN_GAPS = new Set(['light Foot surfaceInput']);

const MARKSSportCategories = [
  ...SPORT_FAMILY_ORDER,
  ...Object.values(SPORT_FAMILY_MEMBERSSportMarkContrast).flatMap((types) => [...types]),
];

function shortfalls(mark: string): string[] {
  const found: string[] = [];
  for (const theme of ['light', 'dark'] as const) {
    const colour = sportMarkColourSportCategories(mark, theme === 'dark');
    const family = isSportFamily(mark) ? mark : getActivityCategory(mark);
    for (const [name, ground] of Object.entries(SURFACES[theme])) {
      const ratio = contrastRatioSportCategories(colour, ground);
      if (ratio >= 3 || KNOWN_GAPS.has(`${theme} ${family} ${name}`)) continue;
      found.push(`${theme} ${name} ${ratio.toFixed(2)}`);
    }
  }
  return found;
}

function hueStrengthMuscleTone(hex: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255) as [
    number,
    number,
    number,
  ];
  const max = Math.max(r, g, b);
  const d = max - Math.min(r, g, b);
  if (d === 0) return 0;
  const h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return (h * 60 + 360) % 360;
}

const AA_MARK = 3;

function relativeLuminanceTextContrast(hex: string): number {
  const [r, g, b] = channels(hex);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrastRatioTextContrast(a: string, b: string): number {
  const [hi, lo] = [relativeLuminanceTextContrast(a), relativeLuminanceTextContrast(b)].sort(
    (x, y) => y - x
  );
  return (hi + 0.05) / (lo + 0.05);
}

const LIGHT_SURFACESTextContrast = {
  surfacePage: colors.surfacePage,
  surface: colors.surface,
  surfaceRaised: colors.surfaceRaised,
};

const DARK_SURFACESTextContrast = {
  surfacePage: darkColors.surfacePage,
  surface: darkColors.surface,
  surfaceRaised: darkColors.surfaceRaised,
};

const MARK_FAMILY = {
  markCyan: colors.markCyan,
};

const MARK_REPLACES = {
  markCyan: colors.chartCyan,
};

const ALL_SURFACES = { ...LIGHT_SURFACESTextContrast, ...DARK_SURFACESTextContrast };

let mockScheme: 'light' | 'dark' = 'light';

const paletteTextContrast = (theme: (typeof THEMES)[number]) =>
  theme === 'dark' ? darkColors : colors;

const UNREAD_PALETTE_KEYS = [
  'chartGreen',
  'chartYellow',
  'chartIndigo',
  'chartRed',
  'sameDirection',
  'eventPriorityA',
  'eventPriorityB',
  'eventPriorityC',
  'workoutCooldown',
];

const UNREAD_EXPORTS = ['mapStyleSwatch', 'mapStyleSwatchIcon', 'gradients', 'glows'];

const STATUSES: RecordingUploadStatus[] = [
  'localOnly',
  'pending',
  'uploading',
  'uploaded',
  'failed',
  'permissionBlocked',
];

function rgbUploadStatusTone(colour: string): [number, number, number, number] {
  const rgba = colour.match(/^rgba\((\d+), (\d+), (\d+), ([\d.]+)\)$/);
  if (rgba) return [Number(rgba[1]), Number(rgba[2]), Number(rgba[3]), Number(rgba[4])];
  const hex = colour.replace('#', '');
  return [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16)).concat(1) as never;
}

function overUploadStatusTone(colour: string, ground: string): [number, number, number] {
  const [r, g, b, a] = rgbUploadStatusTone(colour);
  const [gr, gg, gb] = rgbUploadStatusTone(ground);
  return [r * a + gr * (1 - a), g * a + gg * (1 - a), b * a + gb * (1 - a)];
}

function luminanceUploadStatusTone([r, g, b]: [number, number, number]): number {
  const [lr, lg, lb] = [r, g, b].map((c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * lr + 0.7152 * lg + 0.0722 * lb;
}

function contrastUploadStatusTone(
  a: [number, number, number],
  b: [number, number, number]
): number {
  const [hi, lo] = [luminanceUploadStatusTone(a), luminanceUploadStatusTone(b)].sort(
    (x, y) => y - x
  );
  return (hi + 0.05) / (lo + 0.05);
}

const LIGHT_SURFACE = '#FFFFFF';

const DARK_SURFACE = '#18181B';

const LIGHT_GROUNDS = [LIGHT_SURFACE, '#F8F9FA', '#F1F3F5'] as const;

const DARK_GROUNDS = [DARK_SURFACE, '#1F1F23', '#232328'] as const;

const MIN_ADJACENT_CONTRAST = 1.4;

const MIN_SURFACE_CONTRAST = 4.5;

const POLARITY = ['negative', 'caution', 'positive'] as const;

function channelsVerdictLadder(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  return [0, 2, 4].map((i) => parseInt(clean.substring(i, i + 2), 16) / 255) as [
    number,
    number,
    number,
  ];
}

function relativeLuminanceVerdictLadder(hex: string): number {
  const [r, g, b] = channelsVerdictLadder(hex).map((v) =>
    v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4)
  );
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrastRatioVerdictLadder(a: string, b: string): number {
  const [hi, lo] = [relativeLuminanceVerdictLadder(a), relativeLuminanceVerdictLadder(b)].sort(
    (x, y) => y - x
  );
  return (hi + 0.05) / (lo + 0.05);
}

function chroma(hex: string): number {
  const ch = channelsVerdictLadder(hex);
  return Math.max(...ch) - Math.min(...ch);
}

const bases: MapBase[] = ['light', 'dark', 'satellite'];

afterAll(settleVariants);

vaultDescribe('activityFilterGroupColour', () => {
  beforeAll(() => {
    useVariant('@/shared/app/ThemeProvider', 0);
    useVariant('veloqrs', 0);
    useVariant('@/shared/app', 0);
  });

  /**
   * Scenario: the map's activity-type filter paints each sport family in its own
   * hue. A family with no entry of its own fell through to `colors.success`, the
   * semantic verdict green, so a change to the verdict would have restyled a
   * sport filter.
   *
   * Expected behaviour: no family resolves its colour from a verdict token, and the
   * Other hue, which takes every sport no family lists, reads as a mark at 3:1 on
   * the card.
   */

  /** The verdict palette: what a sport family must never borrow. */

  describe('no sport family is painted from the verdict palette', () => {
    const verdicts = new Set(
      [colors, darkColors].flatMap((palette) =>
        VERDICT_TOKENS.map((token) => palette[token].toUpperCase())
      )
    );

    it.each(
      SPORT_FAMILY_ORDER.flatMap((family) => [[family, false] as const, [family, true] as const])
    )('%s, dark %s', (family, isDark) => {
      expect(verdicts.has(sportMarkColour(family, isDark).toUpperCase())).toBe(false);
    });
  });

  describe('the Other hue stands as its own mark', () => {
    const other = sportMarkColour('Other', false);

    it('reads as a mark on the card in both themes', () => {
      expect(contrastRatio(other, colors.surface)).toBeGreaterThanOrEqual(BARS.mark);
      expect(
        contrastRatio(sportMarkColour('Other', true), darkColors.surface)
      ).toBeGreaterThanOrEqual(BARS.mark);
    });

    it('is its own entry rather than a fallback', () => {
      expect(other).not.toBe(colors.successText);
    });
  });

  describe('the map tab period and distance chips pick a readable fill and ink', () => {
    it.each([false, true])(
      'the selected period and distance chip clears 4.5:1 (dark: %s)',
      (isDark) => {
        const chip = filterChip(isDark);
        expect(contrastRatio(chip.ink, chip.fill)).toBeGreaterThanOrEqual(BARS.text);
      }
    );
  });
});

vaultDescribe('bodyDiagramColours', () => {
  beforeAll(() => {
    useVariant('@/shared/app/ThemeProvider', 0);
    useVariant('veloqrs', 0);
    useVariant('@/shared/app', 0);
  });

  /**
   * Scenario: the strength body diagram shades each trained muscle by one of five
   * volume steps and draws every other muscle in an untrained fill. In the light
   * theme the untrained fill was the darkest thing on the figure, so a muscle with
   * no work outranked one with a little.
   *
   * Expected behaviour: untrained sits closer to the page than every volume step
   * and carries its own outline, the steps stay apart from each other, and the
   * selected muscle is outlined in the primary text colour, in both themes.
   */

  describe.each(THEMES)('the body diagram in the %s theme', (theme) => {
    const roles = bodyDiagram[theme];
    const token = colourTokens[theme];
    const page = (theme === 'dark' ? darkColors : colors).surfacePage;

    it('draws untrained in the neutral fill, outlined in the track colour', () => {
      expect(roles.untrained).toBe(token['fill-neutral']);
      expect(roles.untrainedStroke).toBe(token.track);
    });

    it('shades volume through the five sequential steps', () => {
      expect(roles.steps).toEqual(sequentialRamp[theme]);
    });

    it('never draws untrained further from the page than the lightest volume', () => {
      const untrained = contrastRatioBodyDiagramColours(roles.untrained, page);
      for (const step of roles.steps) {
        expect(contrastRatioBodyDiagramColours(step, page)).toBeGreaterThan(untrained);
      }
    });

    it('keeps each step distinct from the one beside it', () => {
      for (let i = 1; i < roles.steps.length; i++) {
        expect(
          contrastRatioBodyDiagramColours(roles.steps[i - 1]!, roles.steps[i]!)
        ).toBeGreaterThan(1.1);
      }
    });

    it('outlines untrained at the mark bar against the page', () => {
      expect(contrastRatioBodyDiagramColours(roles.untrainedStroke, page)).toBeGreaterThanOrEqual(
        3
      );
    });

    it('outlines the selected muscle in the primary text colour', () => {
      expect(roles.selectedStroke).toBe(token['text-primary']);
    });
  });
});

vaultDescribe('controlRoles', () => {
  beforeAll(() => {
    useVariant('@/shared/app/ThemeProvider', 0);
    useVariant('veloqrs', 0);
    useVariant('@/shared/app', 0);
  });

  /**
   * Scenario: a control's on state, its edge and its focus outline were drawn in
   * the action fill, so the dark fill step moving decided whether a switch track,
   * a selected chip or a field edge could still be seen.
   *
   * Expected behaviour: each control role is its own token in both palettes and
   * holds 3:1 as a mark on every surface of its theme, and white on the on state
   * holds 4.5:1, so a label or a thumb drawn on it reads.
   */

  describe('control roles', () => {
    for (const [theme, { palette, surfaces }] of Object.entries(THEMESControlRoles)) {
      for (const role of MARK_ROLES) {
        it.each(surfaces)(`${theme} ${role} holds 3:1 on %s`, (surface) => {
          expect(palette[role]).toMatch(/^#[0-9A-Fa-f]{6}$/);
          expect(contrastRatioControlRoles(palette[role], palette[surface])).toBeGreaterThanOrEqual(
            3
          );
        });
      }

      it(`${theme} white on controlOn holds 4.5:1`, () => {
        expect(
          contrastRatioControlRoles(colors.textOnFill, palette.controlOn)
        ).toBeGreaterThanOrEqual(4.5);
      });

      it.each(surfaces)(`${theme} textTertiary holds 4.5:1 on %s`, (surface) => {
        expect(
          contrastRatioControlRoles(palette.textTertiary, palette[surface])
        ).toBeGreaterThanOrEqual(4.5);
      });
    }
  });
});

vaultDescribe('groupContrast', () => {
  beforeAll(() => {
    useVariant('@/shared/app/ThemeProvider', 0);
    useVariant('veloqrs', 0);
    useVariant('@/shared/app', 0);
  });

  /**
   * Scenario: the family table covers `colors` and `darkColors`, 150 tokens, and
   * `colors.ts` exports two dozen more groups it does not. A badge label tone
   * added at 2:1 on its own fill passed every gate, which is the same hole the family table closed for the two palettes.
   *
   * Expected behaviour: every exported group is classified in `groupKinds.ts` and
   * measured according to its kind. A `pair` states its own ground, so the pair is
   * measured; a `mark` is measured against the theme's surfaces at 3:1; a `series`
   * is checked for members that are not distinct, because being told apart from each
   * other is the only thing it owes.
   *
   * A group `colors.ts` exports with no line in the table fails, so the next one
   * cannot land unclassified.
   */

  /** WCAG 2.2 AA: 1.4.3 for text, 1.4.11 for a non-text mark. */

  /**
   * A translucent fill over a ground, as the renderer composites it. A pair may
   * state its fill as eight-digit hex, `#22C55E18`, and measuring the ratio
   * against the bare hue rather than against what the eye sees is how a 2:1 label
   * reads as compliant.
   */

  /** Follow a dot path into a group, or into a sibling group with a `..` prefix. */

  /** Every hex string a group holds, however deeply nested. */

  /**
   * The groups the rule is about: every exported object of colours, minus the two
   * palettes the family table already covers and the helpers that are not groups.
   */

  describe('every colour group in the palette file is classified', () => {
    it('leaves none of them out of the table', () => {
      const unclassified = EXPORTED.filter((name) => !(name in GROUP_KINDS));

      expect(unclassified).toStrictEqual([]);
    });

    it('names no group the file has stopped exporting', () => {
      const stale = Object.keys(GROUP_KINDS).filter(
        (name) => !(name in (palette as Record<string, unknown>))
      );

      expect(stale).toStrictEqual([]);
    });

    it('gives every group a reason, so the classification can be argued with', () => {
      const silent = Object.entries(GROUP_KINDS)
        .filter(([, spec]) => spec.reason.trim().length < 20)
        .map(([name]) => name);

      expect(silent).toStrictEqual([]);
    });
  });

  /** The worst ratio a foreground reaches over its ground. */

  describe('a group that states its own ground holds its pair', () => {
    it.each(PAIRS)('%s: %o', (group, pair) => {
      for (const path of pair.on) {
        const key = `${group}:${path}`;
        if (key in GROUP_UNDER_BAR) continue;
        expect(pairRatio(group, pair, path)).toBeGreaterThanOrEqual(BARS[pair.bar]);
      }
    });

    it('still finds every pair on the under-bar list, so the list shortens rather than rots', () => {
      const fixed: string[] = [];
      for (const [group, pair] of PAIRS) {
        for (const path of pair.on) {
          const key = `${group}:${path}`;
          if (key in GROUP_UNDER_BAR && pairRatio(group, pair, path) >= BARS[pair.bar]) {
            fixed.push(key);
          }
        }
      }

      expect(fixed).toStrictEqual([]);
    });
  });

  describe('a group drawn on the theme surface holds the mark bar', () => {
    it.each(MARKS)('%s.%s on the %s theme', (group, path, theme) => {
      const mark = tone(group, path);
      const grounds =
        theme === 'light'
          ? LIGHT_SURFACES
          : theme === 'dark'
            ? DARK_SURFACES
            : [...LIGHT_SURFACES, ...DARK_SURFACES];
      for (const ground of grounds) {
        expect(contrastRatioGroupContrast(mark, ground)).toBeGreaterThanOrEqual(BARS.mark);
      }
    });
  });

  describe('a series is told apart from itself', () => {
    /**
     * The bar a series owes. Not a ratio against a surface: 1.4.11 exempts a graphic
     * whose information is carried another way, and for every one of these it is a
     * label, a legend or a number. What it does owe is that two members which mean
     * different things are not the same colour, which is what a copy-paste breaks.
     */
    it.each(SERIES)('%s keeps its members distinct', (name) => {
      const values = hexes((palette as Record<string, unknown>)[name]);
      // A group with no hex members has nothing to tell apart: `opacity` holds
      // numbers, a series because it carries no information of its own.
      if (values.length === 0) return;

      // Deliberate aliases exist: an activity type that shares another's colour, a
      // mode that reuses a tone. What this holds is that the distinct count has not
      // collapsed, which is what a copy-paste into a new member does.
      expect(new Set(values).size).toBeGreaterThanOrEqual(Math.ceil(values.length / 4));
    });
  });
});

vaultDescribe('mapToolBarHintContrast', () => {
  beforeAll(() => {
    useVariant('@/shared/app/ThemeProvider', 0);
    useVariant('veloqrs', 0);
    useVariant('@/shared/app', 0);
  });

  /**
   * Scenario: the map tool bar draws its hint in a muted, warning or error text
   * tone on the raised surface, in the light and the dark theme.
   *
   * Expected behaviour: each tone clears the 4.5:1 text bar on that surface.
   */

  describe.each([false, true])('the map tool bar hint tones, dark %s', (isDark) => {
    const palette = themePalette(isDark);

    it.each(['textSecondary', 'warningText', 'errorText'] as const)(
      'clears AA on the raised surface for %s',
      (tone) => {
        expect(
          contrastRatioMapToolBarHintContrast(palette[tone], palette.surfaceRaised)
        ).toBeGreaterThanOrEqual(AA_TEXT);
      }
    );
  });
});

vaultDescribe('md3Scheme', () => {
  beforeAll(() => {
    useVariant('@/shared/app/ThemeProvider', 0);
    useVariant('veloqrs', 0);
    useVariant('@/shared/app', 0);
  });

  /**
   * Scenario: Paper's Material 3 components read roles the app never set, such
   * as the snackbar's inverse surface and action label, a text input's outline
   * and label, and a raised surface's elevation tint. A role left out of the
   * theme falls through to the library's purple baseline.
   *
   * Expected behaviour: in both themes every role the baseline defines,
   * elevation levels included, carries a value of the app's own. A role may
   * equal the baseline only where that value is pure black, pure white or
   * transparent, which carry no hue: shadow, scrim, the ground elevation level
   * and white ink on a dark fill.
   */

  describe.each(THEMESMd3Scheme)('the %s Paper scheme', (_name, ours, baseline) => {
    const own = flatten(ours);
    const base = flatten(baseline);

    it('sets every role the baseline defines', () => {
      expect(Object.keys(base).filter((role) => !(role in own))).toEqual([]);
    });

    it('leaves no chromatic role at the baseline value', () => {
      const leaked = Object.keys(base).filter(
        (role) => !isAchromatic(base[role]) && same(own[role], base[role])
      );

      expect(leaked).toEqual([]);
    });

    it('tells a tinted baseline grey from a pure one', () => {
      expect(isAchromatic(base.surface)).toBe(false);
      expect(isAchromatic(base.shadow)).toBe(true);
    });
  });
});

vaultDescribe('primaryFillInk', () => {
  beforeAll(() => {
    useVariant('@/shared/app/ThemeProvider', 0);
    useVariant('veloqrs', 0);
    useVariant('@/shared/app', 0);
  });

  /**
   * Scenario: the action colour is the app's blue, drawn as a filled control with
   * a white label, as a link and as the Paper and notification accents. The
   * previous teal took dark ink because white read 3.74:1 on it, so a label, a
   * link or a native accent left on the old values reads teal beside a blue icon.
   *
   * Expected behaviour: in both themes the label on a filled primary control is
   * the light ink and clears 4.5:1 on the fill, links clear 4.5:1 on every surface
   * of their theme, and no action role sits in the teal hue band.
   */

  /** Hue in degrees, 0 to 360. */

  /** Tailwind's teal steps run from 166 to 175 degrees; the band takes a margin. */

  describe.each(THEMESPrimaryFillInk)('the $name action roles', ({ palette, paper, surfaces }) => {
    it('label a filled primary control in the light ink at 4.5:1', () => {
      // One ink serves the filled primary in both themes.
      expect(luminancePrimaryFillInk(colors.textOnFill)).toBeGreaterThan(
        luminancePrimaryFillInk(palette.actionPrimary)
      );
      expect(contrast(colors.textOnFill, palette.actionPrimary)).toBeGreaterThanOrEqual(AA_TEXT);
    });

    it('label a filled Paper primary at 4.5:1', () => {
      expect(contrast(paper.onPrimary, paper.primary)).toBeGreaterThanOrEqual(AA_TEXT);
      expect(contrast(paper.inversePrimary, paper.inverseSurface)).toBeGreaterThanOrEqual(3);
    });

    it('draw a link at 4.5:1 on every surface', () => {
      for (const surface of surfaces) {
        expect(contrast(palette.actionLink, surface)).toBeGreaterThanOrEqual(AA_TEXT);
      }
    });

    it('carry no teal', () => {
      const roles = {
        primary: palette.actionPrimary,
        primaryHover: palette.actionPrimaryHover,
        primaryLight: palette.actionSecondary,
        actionLink: palette.actionLink,
        chartAccentText: palette.actionLink,
        paperPrimary: paper.primary,
        paperPrimaryContainer: paper.primaryContainer,
        paperInversePrimary: paper.inversePrimary,
      };
      expect(Object.entries(roles).filter(([, hex]) => isTeal(hex))).toEqual([]);
    });
  });

  it('gives native code the blue as the notification accent', () => {
    expect(isTeal(nativeColours.notificationAccent)).toBe(false);
    expect(nativeColours.notificationAccent).toBe(colors.actionPrimary);
  });
});

vaultDescribe('sectionPalette', () => {
  beforeAll(() => {
    useVariant('@/shared/app/ThemeProvider', 0);
    useVariant('veloqrs', 0);
    useVariant('@/shared/app', 0);
  });

  /**
   * Scenario: a section is drawn in one of five hues on every map base, with a
   * number printed over the hue.
   *
   * Expected behaviour: each hue clears 3:1 against the edge drawn under it on
   * every base, and each hue's ink clears 4.5:1 on it in both themes.
   */

  describe('the section palette', () => {
    const light = colourTokens.light as Record<string, string>;
    const dark = colourTokens.dark as Record<string, string>;

    it('is the five section tokens, in order', () => {
      expect(sectionPalette).toEqual(SLOTS.map((n) => light[`section-${n}`]));
      expect(SLOTS.map((n) => dark[`section-${n}`])).toEqual([...sectionPalette]);
    });

    it.each(SLOTS.flatMap((n) => ['light', 'dark', 'satellite'].map((base) => [n, base] as const)))(
      'section-%i clears 3:1 against the %s base edge',
      (n, base) => {
        expect(
          contrastSectionPalette(light[`section-${n}`]!, light[`map-${base}-edge`]!)
        ).toBeGreaterThanOrEqual(3);
      }
    );

    it.each(
      SLOTS.flatMap(
        (n) =>
          [
            [n, 'light'],
            [n, 'dark'],
          ] as const
      )
    )('section-%i-ink clears 4.5:1 on its fill in the %s theme', (n, theme) => {
      const t = theme === 'light' ? light : dark;
      expect(
        contrastSectionPalette(t[`section-${n}-ink`]!, t[`section-${n}`]!)
      ).toBeGreaterThanOrEqual(4.5);
    });

    it('prints dark ink on every slot', () => {
      expect(sectionPaletteInk).toEqual(SLOTS.map(() => 'dark'));
    });
  });
});

vaultDescribe('sportCategories', () => {
  beforeAll(() => {
    useVariant('@/shared/app/ThemeProvider', 0);
    useVariant('veloqrs', 0);
    useVariant('@/shared/app', 0);
  });

  describe('sport family views', () => {
    it('draws the families in the engine stack order', () => {
      expect(SPORT_FAMILY_ORDER).toEqual([
        'Ride',
        'Winter',
        'Run',
        'Water',
        'Foot',
        'Strength',
        'Other',
      ]);
      expect(Object.keys(SPORT_FAMILY_ICONS)).toEqual(SPORT_FAMILY_ORDER);
      expect(Object.keys(SPORT_FAMILY_LABELS)).toEqual(SPORT_FAMILY_ORDER);
    });

    it('files each type under the family whose list names it', () => {
      for (const [family, types] of Object.entries(SPORT_FAMILY_MEMBERS)) {
        for (const type of types) expect(getActivityCategory(type)).toBe(family);
      }
      expect(getActivityCategory('IceSkate')).toBe('Winter');
      expect(getActivityCategory('Snowshoe')).toBe('Winter');
      expect(getActivityCategory('Hike')).toBe('Foot');
      expect(getActivityCategory('Swim')).toBe('Water');
      expect(getActivityCategory('InlineSkate')).toBe('Other');
    });

    it('files a type no family lists under Other', () => {
      expect(getActivityCategory('Floorball')).toBe('Other');
      expect(getActivityCategory('')).toBe('Other');
      expect(getActivityCategory('ride')).toBe('Other');
    });
  });

  /**
   * Scenario: a sport's colour had several owners. The palette held a hue per
   * sport (`ride`, `run`, `swim` and their text and chip-fill variants), the
   * theme a per-type fill and two per-type inks, the fitness store its own
   * colour and text tables, and the widget snapshot shipped a copy of the
   * per-type table. A change to a family's token moved only the surfaces that
   * happened to read it.
   *
   * Expected behaviour: the family table and its tokens are the one owner. The
   * palette carries no sport key, no per-type ink table is exported, the fitness
   * store carries no sport colours, and every family and every type resolves to
   * a family token in both themes.
   */

  describe('sport colour owner', () => {
    it.each([
      ['colors', theme.colors],
      ['darkColors', theme.darkColors],
    ] as const)('%s carries no sport key', (_name, palette) => {
      const keys = Object.keys(palette);
      expect(keys.filter((key) => RETIRED_PALETTE_KEYS.includes(key))).toEqual([]);
    });

    it('exports no per-type ink table', () => {
      expect(Object.keys(theme)).not.toContain('activityTypeInk');
      expect(Object.keys(theme)).not.toContain('activityTypeInkDark');
    });

    it('keeps no second family table beside the engine one', () => {
      expect(Object.keys(sportCategories)).not.toContain('ACTIVITY_CATEGORIES');
    });

    it('keeps no sport colours in the fitness store', () => {
      expect(Object.keys(sportPreference)).not.toContain('SPORT_COLORS');
      expect(Object.keys(sportPreference)).not.toContain('SPORT_TEXT_COLORS');
      expect(Object.keys(sportPreference)).not.toContain('SPORT_TEXT_COLORS_DARK');
    });

    it.each([false, true])('draws every family and type from a family token, dark %s', (isDark) => {
      const steps = sportFamilyColours[isDark ? 'dark' : 'light'];
      const tokens = new Set(Object.values(steps).flat());
      for (const [family, types] of Object.entries(SPORT_FAMILY_MEMBERSSportColourOwner)) {
        expect(sportCategories.sportMarkColour(family, isDark)).toBe(
          steps[family as keyof typeof steps][0]
        );
        for (const type of types) {
          expect(tokens).toContain(sportCategories.sportMarkColour(type, isDark));
        }
      }
      expect(sportCategories.sportMarkColour('NotASport', isDark)).toBe(steps.Other[0]);
    });
  });

  /**
   * Scenario: an activity type's icon is drawn in its sport's mark colour straight
   * on a sheet, card or screen surface: the type picker, the record screen's chips
   * and planned workouts, the recordings list, the recording header, the feed card.
   *
   * Expected behaviour: every family's and every type's mark clears the 3:1 a
   * mark owes on every surface of the theme on screen, light and dark, apart
   * from the one gap the family tokens carry today.
   */

  /** Family and ground pairs under 3:1 in the tokens today: light foot is 2.87:1 on the input ground. */

  /** Every mark, theme and ground under 3:1 that the known gaps do not name. */

  describe('sport marks', () => {
    it.each(MARKSSportCategories)(
      'draws %s at 3:1 or more on every surface of both themes',
      (mark) => {
        expect(shortfalls(mark)).toEqual([]);
      }
    );
  });
});

vaultDescribe('strengthMuscleTone', () => {
  beforeAll(() => {
    useVariant('@/shared/app/ThemeProvider', 0);
    useVariant('veloqrs', 0);
    useVariant('@/shared/app', 0);
  });

  /**
   * Scenario: strength marked a primary and an assisting muscle in teal on the feed card
   * and the screen's dots, while the screen's body diagram drew them in the blue
   * sequential ramp.
   *
   * Expected behaviour: the two roles are steps of the sequential ramp in each theme, so
   * every strength surface reads one blue, and neither sits in the teal hue band.
   */

  describe.each(['light', 'dark'] as const)('strength muscle roles, %s', (mode) => {
    const roles = bodyDiagram[mode];

    it('are steps of the sequential ramp, the primary the stronger', () => {
      expect(roles.steps).toContain(roles.primary);
      expect(roles.steps).toContain(roles.secondary);
      expect(roles.primary).not.toBe(roles.secondary);
    });

    it('carry no teal', () => {
      for (const hex of [roles.primary, roles.secondary]) {
        expect(hueStrengthMuscleTone(hex)).toBeGreaterThan(190);
      }
    });
  });

  it('keeps no separate strength hue beside the roles', () => {
    expect('strengthTone' in theme).toBe(false);
  });
});

vaultDescribe('textContrast', () => {
  beforeAll(() => {
    useVariant('@/shared/app/ThemeProvider', 1);
    useVariant('veloqrs', 0);
    useVariant('@/shared/app', 0);
  });

  describe('textContrast', () => {
    beforeAll(() => {
      useVariant('@/shared/app/ThemeProvider', 0);
    });

    /**
     * Scenario: the accessibility bar puts text at 4.5:1 against its background,
     * checked over the token file rather than over eighty-two screens. Colour has
     * been in one place since the token sweep, so this is one test rather than a
     * per-screen audit.
     *
     * Expected behaviour: the two text tokens the screens actually read for body
     * copy clear 4.5:1 on every surface they are drawn on, in both themes.
     * `textDisabled` is deliberately not held to it: WCAG 1.4.3 exempts text on an
     * inactive control, and an exemption written down is not the same as a gap
     * nobody noticed.
     */

    /** WCAG 2.2 AA for body text. */

    /**
     * WCAG 2.2 AA for a graphical object that is required to understand the
     * content. A fill the athlete reads text on is not one; a border, a legend
     * swatch or a bar that is the only carrier of its meaning is.
     */

    describe('region tints', () => {
      it('lifts the idle and selected regions in dark mode', () => {
        const idle = darkColors.stateHover;
        const active = darkColors.statePressed;

        const red = (tint: string) => Number(tint.match(/^rgba\((\d+), /)?.[1]);
        expect(red(idle)).toBeGreaterThan(200);
        expect(red(active)).toBeGreaterThan(200);
        const alpha = (tint: string) => Number(tint.match(/, ([\d.]+)\)$/)?.[1]);
        expect(alpha(idle)).toBeGreaterThan(0);
        expect(alpha(active)).toBeGreaterThan(alpha(idle));
      });
    });

    describe('contrastRatio', () => {
      it('puts black on white at 21:1 and a colour against itself at 1:1', () => {
        expect(contrastRatioTextContrast('#000000', '#FFFFFF')).toBeCloseTo(21, 1);
        expect(contrastRatioTextContrast('#18181B', '#18181B')).toBeCloseTo(1, 5);
      });

      it('does not care which way round the pair is given', () => {
        expect(contrastRatioTextContrast('#18181B', '#FFFFFF')).toBeCloseTo(
          contrastRatioTextContrast('#FFFFFF', '#18181B'),
          5
        );
      });
    });

    describe('body text clears AA on every surface it is drawn on', () => {
      it.each(Object.keys(LIGHT_SURFACESTextContrast))('light textPrimary on %s', (surface) => {
        const ground =
          LIGHT_SURFACESTextContrast[surface as keyof typeof LIGHT_SURFACESTextContrast];
        expect(contrastRatioTextContrast(colors.textPrimary, ground)).toBeGreaterThanOrEqual(
          AA_TEXT
        );
      });

      it.each(Object.keys(LIGHT_SURFACESTextContrast))('light textSecondary on %s', (surface) => {
        const ground =
          LIGHT_SURFACESTextContrast[surface as keyof typeof LIGHT_SURFACESTextContrast];
        expect(contrastRatioTextContrast(colors.textSecondary, ground)).toBeGreaterThanOrEqual(
          AA_TEXT
        );
      });

      it.each(Object.keys(DARK_SURFACESTextContrast))('dark textPrimary on %s', (surface) => {
        const ground = DARK_SURFACESTextContrast[surface as keyof typeof DARK_SURFACESTextContrast];
        expect(contrastRatioTextContrast(darkColors.textPrimary, ground)).toBeGreaterThanOrEqual(
          AA_TEXT
        );
      });

      it.each(Object.keys(DARK_SURFACESTextContrast))('dark textSecondary on %s', (surface) => {
        const ground = DARK_SURFACESTextContrast[surface as keyof typeof DARK_SURFACESTextContrast];
        expect(contrastRatioTextContrast(darkColors.textSecondary, ground)).toBeGreaterThanOrEqual(
          AA_TEXT
        );
      });

      /**
       * Two tokens holding the same pair in both themes distinguish nothing, so the
       * next sweep mixes them. A third grey rung was one: after the contrast repair it held
       * `textSecondary`'s two values at 269 sites.
       */
      it('gives no two text rungs the same light and dark pair', () => {
        const owners = new Map<string, string>();
        const duplicates: string[] = [];
        for (const [token, family] of Object.entries(TOKEN_FAMILIES)) {
          if (family !== 'text' || !token.startsWith('text')) continue;
          const light = (colors as Record<string, unknown>)[token];
          const dark = (darkColors as Record<string, unknown>)[token];
          if (typeof light !== 'string' || typeof dark !== 'string') continue;
          const key = `${light.toLowerCase()}|${dark.toLowerCase()}`;
          const first = owners.get(key);
          if (first) duplicates.push(`${token} repeats ${first}`);
          else owners.set(key, token);
        }

        expect(duplicates).toEqual([]);
      });

      /**
       * The series hues drawn as text. Fourteen of them coloured a number or a label
       * somewhere, and 1.4.11's exemption for a graphical object does not reach text
       * at all, so each of these sites either took a text token or took a variant of
       * its own hue measured here. Lightness moves, hue and saturation do not, so the
       * screen still reads gold for a PR and green for the optimal zone.
       */
      const TEXT_VARIANTS = [
        'chartFtpText',
        'formOptimalText',
        'chartHrvText',
        'chartRhrText',
      ] as const;

      it.each(TEXT_VARIANTS)('light %s clears AA on every light surface', (token) => {
        for (const ground of Object.values(LIGHT_SURFACESTextContrast)) {
          expect(contrastRatioTextContrast(colors[token], ground)).toBeGreaterThanOrEqual(AA_TEXT);
        }
      });

      it.each(TEXT_VARIANTS)('dark %s clears AA on every dark surface', (token) => {
        for (const ground of Object.values(DARK_SURFACESTextContrast)) {
          expect(contrastRatioTextContrast(darkColors[token], ground)).toBeGreaterThanOrEqual(
            AA_TEXT
          );
        }
      });

      /**
       * A variant that is the same hex as the fill it replaces would pass the ratio
       * check on a dark ground and change nothing on a light one, which is how the
       * light half of a pair goes missing.
       */
      it.each(TEXT_VARIANTS)('light %s is darker than the fill hue it stands in for', (token) => {
        const fill = token.replace(/Text$/, '') as keyof typeof colors;
        expect(relativeLuminanceTextContrast(colors[token])).toBeLessThan(
          relativeLuminanceTextContrast(colors[fill] as string)
        );
      });

      it('holds every text variant with headroom, not on the line', () => {
        const worst = Math.min(
          ...TEXT_VARIANTS.flatMap((token) => [
            ...Object.values(LIGHT_SURFACESTextContrast).map((g) =>
              contrastRatioTextContrast(colors[token], g)
            ),
            ...Object.values(DARK_SURFACESTextContrast).map((g) =>
              contrastRatioTextContrast(darkColors[token], g)
            ),
          ])
        );

        expect(worst).toBeGreaterThan(AA_TEXT);
      });

      it('holds the worst body text pair with headroom, not on the line', () => {
        const worst = Math.min(
          ...Object.values(LIGHT_SURFACESTextContrast).map((g) =>
            contrastRatioTextContrast(colors.textSecondary, g)
          ),
          ...Object.values(DARK_SURFACESTextContrast).map((g) =>
            contrastRatioTextContrast(darkColors.textSecondary, g)
          )
        );

        expect(worst).toBeGreaterThan(AA_TEXT);
      });
    });

    /**
     * Scenario: Paper draws text in its on-roles over the matching fill: a contained
     * button's label, a snackbar's message and its action, a text input's label.
     *
     * Expected behaviour: each pair clears 4.5:1 in both themes.
     */

    describe('the Paper on-roles clear AA on the role they sit on', () => {
      const PAIRS = [
        ['onPrimary', 'primary'],
        ['inverseOnSurface', 'inverseSurface'],
        ['inversePrimary', 'inverseSurface'],
        ['onSurfaceVariant', 'surface'],
      ] as const;

      const SCHEMES = [
        ['light', lightThemeTextContrast.colors],
        ['dark', darkThemeTextContrast.colors],
      ] as const;

      describe.each(SCHEMES)('%s', (_name, scheme) => {
        it.each(PAIRS)('%s on %s', (text, ground) => {
          expect(contrastRatioTextContrast(scheme[text], scheme[ground])).toBeGreaterThanOrEqual(
            AA_TEXT
          );
        });
      });
    });

    /**
     * Scenario: the five form-zone tokens are fills for the chart bands and the
     * sparkline, and the widget still names the zone in a text tint of each. A band
     * is a ground and 1.4.11 exempts it; text is held to 1.4.3 at 4.5:1 whatever
     * names it.
     *
     * Expected behaviour: the text family beside the fills clears 4.5:1 on every
     * surface a zone-coloured word is drawn on, in both themes, including the two
     * widget grounds.
     */

    describe('form zone text clears AA on every surface it is drawn on', () => {
      const ZONES: FormZone[] = ['highRisk', 'optimal', 'greyZone', 'fresh', 'transition'];
      const textTokens = (
        palette: typeof colors | typeof darkColors
      ): Record<FormZone, string> => ({
        highRisk: palette.formHighRiskText,
        optimal: palette.formOptimalText,
        greyZone: palette.formGreyZoneText,
        fresh: palette.formFreshText,
        transition: palette.formTransitionText,
      });
      const FORM_ZONE_TEXT_COLORS = textTokens(colors);
      const FORM_ZONE_TEXT_COLORS_DARK = textTokens(darkColors);

      const LIGHT_GROUNDS = {
        ...LIGHT_SURFACESTextContrast,
        widgetSurface: widgetPalette.light.surface,
      };
      const DARK_GROUNDS = {
        ...DARK_SURFACESTextContrast,
        widgetSurface: widgetPalette.dark.surface,
      };

      it.each(ZONES)('light %s text on every light ground', (zone) => {
        for (const ground of Object.values(LIGHT_GROUNDS)) {
          expect(
            contrastRatioTextContrast(FORM_ZONE_TEXT_COLORS[zone], ground)
          ).toBeGreaterThanOrEqual(AA_TEXT);
        }
      });

      it.each(ZONES)('dark %s text on every dark ground', (zone) => {
        for (const ground of Object.values(DARK_GROUNDS)) {
          expect(
            contrastRatioTextContrast(FORM_ZONE_TEXT_COLORS_DARK[zone], ground)
          ).toBeGreaterThanOrEqual(AA_TEXT);
        }
      });

      it('leaves the fills alone, which are grounds and stay below the text bar', () => {
        expect(contrastRatioTextContrast(FORM_ZONE_COLORS.greyZone, colors.surface)).toBeLessThan(
          AA_TEXT
        );
        expect(FORM_ZONE_TEXT_COLORS.greyZone).not.toBe(FORM_ZONE_COLORS.greyZone);
      });

      it('holds the worst pair with headroom, not on the line', () => {
        const worst = Math.min(
          ...ZONES.flatMap((zone) => [
            ...Object.values(LIGHT_GROUNDS).map((g) =>
              contrastRatioTextContrast(FORM_ZONE_TEXT_COLORS[zone], g)
            ),
            ...Object.values(DARK_GROUNDS).map((g) =>
              contrastRatioTextContrast(FORM_ZONE_TEXT_COLORS_DARK[zone], g)
            ),
          ])
        );

        expect(worst).toBeGreaterThan(AA_TEXT);
      });
    });

    /**
     * Scenario: the widget's age line turns amber past 24 hours and is the only thing that says the
     * numbers are old, drawn at caption size on the widget surface.
     *
     * Expected behaviour: the amber clears 4.5:1 on the widget surface of its own scheme.
     */

    describe('the widget stale age line clears AA on its surface', () => {
      it('light', () => {
        expect(
          contrastRatioTextContrast(widgetPalette.light.warning, widgetPalette.light.surface)
        ).toBeGreaterThanOrEqual(AA_TEXT);
      });

      it('dark', () => {
        expect(
          contrastRatioTextContrast(widgetPalette.dark.warning, widgetPalette.dark.surface)
        ).toBeGreaterThanOrEqual(AA_TEXT);
      });
    });

    /**
     * Scenario: a mark is the only thing that says an effort is the personal best
     * or is the activity being looked at. WCAG 1.4.11 exempts a mark whose meaning
     * is carried some other way; where nothing else carries it, the mark is a
     * graphical object and owes 3:1.
     *
     * Expected behaviour: the mark-grade tokens clear it on every surface they are
     * drawn on. `chartGold` and the emerald run track do not, which is why the mark tokens
     * exist beside them.
     */

    describe('a mark that carries its own meaning clears AA for a graphical object', () => {
      const LIGHT_MARKS = {
        chartGoldMark: colors.achievement,
        chartGreenMark: colors.chartGreenMark,
        chartReference: colourTokens.light['chart-reference'],
      };

      const DARK_MARKS = {
        chartGoldMark: darkColors.achievement,
        chartGreenMark: darkColors.chartGreenMark,
        chartReference: colourTokens.dark['chart-reference'],
      };

      it.each(Object.keys(LIGHT_MARKS))('light %s on every light surface', (mark) => {
        const tone = LIGHT_MARKS[mark as keyof typeof LIGHT_MARKS];
        for (const ground of Object.values(LIGHT_SURFACESTextContrast)) {
          expect(contrastRatioTextContrast(tone, ground)).toBeGreaterThanOrEqual(AA_MARK);
        }
      });

      it.each(Object.keys(DARK_MARKS))('dark %s on every dark surface', (mark) => {
        const tone = DARK_MARKS[mark as keyof typeof DARK_MARKS];
        for (const ground of Object.values(DARK_SURFACESTextContrast)) {
          expect(contrastRatioTextContrast(tone, ground)).toBeGreaterThanOrEqual(AA_MARK);
        }
      });
    });

    /**
     * The mark family. Each entry is a tone drawn where the graphic is the only
     * carrier of its meaning, so it answers to 1.4.11 rather than to the no-bar
     * rule a ground gets. One tone serves both themes, which is why every one is
     * measured against all six surfaces rather than against its own theme's three.
     */

    /** The fill token each mark tone darkens, and which is why it exists. */

    describe('a mark holds 3:1 on every surface it can be drawn on', () => {
      it.each(Object.keys(MARK_FAMILY))('%s', (token) => {
        const mark = MARK_FAMILY[token as keyof typeof MARK_FAMILY];
        for (const ground of Object.values(ALL_SURFACES)) {
          expect(contrastRatioTextContrast(mark, ground)).toBeGreaterThanOrEqual(AA_MARK);
        }
      });

      it.each(Object.keys(MARK_REPLACES))('%s darkens a fill that could not carry one', (token) => {
        const fill = MARK_REPLACES[token as keyof typeof MARK_REPLACES];
        const worst = Math.min(
          ...Object.values(LIGHT_SURFACESTextContrast).map((g) =>
            contrastRatioTextContrast(fill, g)
          )
        );

        expect(worst).toBeLessThan(AA_MARK);
      });
    });

    describe('the marks the screens draw come from that family', () => {
      it('keys every form zone with a tone that clears the bar in its own theme', () => {
        for (const [isDark, grounds] of [
          [false, LIGHT_SURFACESTextContrast],
          [true, DARK_SURFACESTextContrast],
        ] as const) {
          for (const zone of Object.keys(FORM_ZONE_COLORS) as (keyof typeof FORM_ZONE_COLORS)[]) {
            for (const ground of Object.values(grounds)) {
              expect(
                contrastRatioTextContrast(formZoneColor(zone, isDark), ground)
              ).toBeGreaterThanOrEqual(AA_MARK);
            }
          }
        }
      });

      it("draws the power, gap and W'bal streams in a tone that clears the bar", () => {
        for (const [theme, grounds] of [
          ['light', LIGHT_SURFACESTextContrast],
          ['dark', DARK_SURFACESTextContrast],
        ] as const) {
          const streams = chartStreamColors[theme];
          for (const stream of [streams.power, streams.gap, streams.wbal]) {
            for (const ground of Object.values(grounds)) {
              expect(contrastRatioTextContrast(stream, ground)).toBeGreaterThanOrEqual(AA_MARK);
            }
          }
        }
      });
    });

    /**
     * Scenario: the palette had no rule separating a text token from a fill token,
     * so nothing stopped the next one landing under the bar. Four did, and each was
     * found by somebody reading a screen rather than by a gate.
     *
     * Expected behaviour: every token in `colors` and `darkColors` is in a family,
     * a text token clears 4.5:1 and a mark 3:1 on the grounds it is drawn on in the
     * theme it lives in, and a token under its bar today is named in `UNDER_BAR`
     * with the item that owns it. An unclassified token fails, which is what stops
     * the next one.
     */

    describe('every palette token answers to its family bar', () => {
      const THEMES = {
        light: { palette: colors as Record<string, string>, surfaces: LIGHT_SURFACESTextContrast },
        dark: {
          palette: darkColors as Record<string, string>,
          surfaces: DARK_SURFACESTextContrast,
        },
      };

      const isHex = (value: string) => /^#[0-9A-Fa-f]{6}$/.test(value);

      const resolve = (theme: keyof typeof THEMES) => (ground: string) =>
        THEMES[theme].palette[ground] ?? colors[ground as keyof typeof colors];

      /**
       * The grounds a token is measured on: its own pair, or its theme's surfaces
       * and any status tint it is drawn on.
       */
      function grounds(token: string, theme: keyof typeof THEMES): string[] {
        const named = TOKEN_GROUNDS[token];
        if (named) return named.map(resolve(theme));
        return [
          ...Object.values(THEMES[theme].surfaces),
          ...(TINT_GROUNDS[token] ?? []).map(resolve(theme)),
        ];
      }

      it('names only tints that exist in both palettes', () => {
        const named = [...new Set(Object.values(TINT_GROUNDS).flat())];

        expect(named.filter((g) => !(g in colors) || !(g in darkColors))).toStrictEqual([]);
        expect(Object.keys(TINT_GROUNDS).filter((t) => TOKEN_FAMILIES[t] !== 'text')).toStrictEqual(
          []
        );
      });

      function worstRatio(token: string, theme: keyof typeof THEMES): number | null {
        const value = THEMES[theme].palette[token];
        if (value === undefined || !isHex(value)) return null;
        return Math.min(
          ...grounds(token, theme).map((ground) =>
            contrastRatioTextContrast(value, ground as string)
          )
        );
      }

      const classified = Object.keys(TOKEN_FAMILIES);
      const palettes = [...new Set([...Object.keys(colors), ...Object.keys(darkColors)])];
      const held = classified.filter(
        (token) => TOKEN_FAMILIES[token] !== 'ground' && !(token in FAMILY_EXEMPTIONS)
      );

      it('classifies every token in both palettes', () => {
        expect(palettes.filter((token) => !(token in TOKEN_FAMILIES))).toStrictEqual([]);
      });

      it('classifies nothing that is not a token, so the table cannot rot', () => {
        expect(classified.filter((token) => !palettes.includes(token))).toStrictEqual([]);
      });

      // The brand hues resolve in neither theme, so the guard refuses each one as a
      // text colour by reading this table: an unlisted hue would be refused too,
      // but only once something drew it.
      it('classifies every brand hue, and none of them as text', () => {
        expect(Object.keys(brand).filter((key) => !(key in BRAND_FAMILIES))).toStrictEqual([]);
        expect(Object.keys(BRAND_FAMILIES).filter((key) => !(key in brand))).toStrictEqual([]);
        expect(Object.values(BRAND_FAMILIES)).not.toContain('text');
      });

      it('holds every exemption and every failure to a token that exists', () => {
        const named = [...Object.keys(FAMILY_EXEMPTIONS), ...Object.keys(UNDER_BAR)];

        expect(named.filter((token) => !palettes.includes(token))).toStrictEqual([]);
      });

      /**
       * An rgba or a `transparent` cannot be measured against anything, so it can
       * only be a ground. A text or mark token has to be a colour a ratio is
       * defined for.
       */
      it('gives every text and mark token a measurable colour', () => {
        const unmeasurable = held.filter((token) =>
          (['light', 'dark'] as const).some((theme) => {
            const value = THEMES[theme].palette[token];
            return value !== undefined && !isHex(value);
          })
        );

        expect(unmeasurable).toStrictEqual([]);
      });

      it.each(held.filter((token) => !(token in UNDER_BAR)))('%s clears its bar', (token) => {
        const bar = FAMILY_BARS[TOKEN_FAMILIES[token]];

        for (const theme of ['light', 'dark'] as const) {
          const worst = worstRatio(token, theme);
          if (worst === null) continue;
          expect(`${token} ${theme} ${worst.toFixed(2)}`).toBe(
            `${token} ${theme} ${Math.max(worst, bar).toFixed(2)}`
          );
        }
      });

      /**
       * The three semantic hues each have a deep tone for the word and keep the
       * bright one for the fill under it: success, warning and, since the error
       * sweep, error. A screen that draws a word in the fill is what the detector
       * below catches.
       */
      it('gives each semantic fill a text tone that clears the text bar', () => {
        for (const [fill, deep] of [
          ['successFill', 'successText'],
          ['warningFill', 'warningText'],
        ] as const) {
          expect(TOKEN_FAMILIES[fill]).toBe('ground');
          expect(TOKEN_FAMILIES[deep]).toBe('text');
          expect(worstRatio(deep, 'light')).toBeGreaterThanOrEqual(FAMILY_BARS.text);
          expect(worstRatio(deep, 'dark')).toBeGreaterThanOrEqual(FAMILY_BARS.text);
          expect(worstRatio(fill, 'light')).toBeLessThan(FAMILY_BARS.text);
        }
      });

      // The list only shortens. An entry that has been repaired fails here rather
      // than going quiet, and the one test runs whatever the list holds, so an
      // empty list is checked the same way as a full one.
      it('names only tokens that are still under their bar', () => {
        const repaired = Object.keys(UNDER_BAR).filter((token) => {
          const bar = FAMILY_BARS[TOKEN_FAMILIES[token]];
          const worst = (['light', 'dark'] as const)
            .map((theme) => worstRatio(token, theme))
            .filter((ratio): ratio is number => ratio !== null);
          return bar === undefined || worst.length === 0 || Math.min(...worst) >= bar;
        });

        expect(repaired).toEqual([]);
      });
    });

    /**
     * Scenario: the Record widget writes its label in white over its own gradient,
     * 18pt semibold on iOS and 8 to 12sp bold on Android, neither of which is large
     * text, so the bar is 4.5:1 at both ends of the gradient in both schemes.
     *
     * Expected behaviour: every stop carries the white label at AA text, and the
     * stops are the `recording` tones the in-app record button wears, so the record
     * action is one colour wherever the app draws it.
     */

    describe('the Record widget label clears AA on its own chrome', () => {
      it.each(['light', 'dark'] as const)('white on every %s gradient stop', (scheme) => {
        const { gradientStart, gradientEnd } = widgetRecord[scheme];
        for (const stop of [gradientStart, gradientEnd]) {
          expect(contrastRatioTextContrast(widgetRecord.foreground, stop)).toBeGreaterThanOrEqual(
            AA_TEXT
          );
        }
      });

      it.each(['light', 'dark'] as const)(
        'paints the %s chrome in the recording tone',
        (scheme) => {
          expect(widgetRecord[scheme].gradientStart).toBe(recording[scheme]);
          expect(widgetRecord[scheme].gradientEnd).toBe(recording[scheme]);
          expect(widgetRecord[scheme].accent).toBe(recording[scheme]);
        }
      );

      it.each(['light', 'dark'] as const)(
        'separates the %s record glyph from the widget surface at the mark bar',
        (scheme) => {
          expect(
            contrastRatioTextContrast(widgetRecord[scheme].accent, widgetPalette[scheme].surface)
          ).toBeGreaterThanOrEqual(AA_MARK);
        }
      );
    });

    /**
     * Scenario: the record role is one red on the button, the live dot, the
     * widgets, the Live Activity and the notifications, with white on it, and the
     * dot is a mark drawn straight on the screen's own surfaces.
     *
     * Expected behaviour: the dark tone is the guide's `#D1352F`, white clears AA
     * text on each tone, and each tone clears the mark bar on every surface of its
     * own theme.
     */

    describe('the record role', () => {
      it('takes the guide dark value', () => {
        expect(recording.dark.toUpperCase()).toBe('#D1352F');
      });

      it.each(['light', 'dark'] as const)('carries white at AA text in %s', (theme) => {
        expect(contrastRatioTextContrast('#FFFFFF', recording[theme])).toBeGreaterThanOrEqual(
          AA_TEXT
        );
      });

      it.each([
        ['light', LIGHT_SURFACESTextContrast],
        ['dark', DARK_SURFACESTextContrast],
      ] as const)('separates from every %s surface at the mark bar', (theme, surfaces) => {
        for (const [name, ground] of Object.entries(surfaces)) {
          expect(`${name} ${contrastRatioTextContrast(recording[theme], ground) >= AA_MARK}`).toBe(
            `${name} true`
          );
        }
      });
    });
  });

  describe('dataColourTokens', () => {
    beforeAll(() => {
      useVariant('@/shared/app/ThemeProvider', 1);
    });

    /**
     * Scenario: the style guide gives the data colours as tokens, one value per
     * theme: a colour per activity stream, a family colour per sport, a five-step
     * sequential ramp, a diverging ramp of three steps each side of a grey
     * midpoint, a direction pair, and one hue each for fitness and fatigue. The app
     * held its own hand-picked set, one value for both themes, and drew fatigue in
     * pink on the home sparkline and the widgets and in purple on the charts.
     *
     * Expected behaviour: every data colour owner returns its token's value in the
     * theme it is asked for, and every surface that draws fitness or fatigue reads
     * the same hue in the same theme.
     */

    afterEach(() => {
      mockScheme = 'light';
    });

    describe.each(THEMES)('the %s theme', (theme) => {
      const token = colourTokens[theme];
      const isDark = theme === 'dark';

      it('draws each stream in its stream token, speed and pace as one measurement', () => {
        expect(chartStreamColour('power', isDark)).toBe(token['stream-power']);
        expect(chartStreamColour('heartrate', isDark)).toBe(token['stream-heartrate']);
        expect(chartStreamColour('cadence', isDark)).toBe(token['stream-cadence']);
        expect(chartStreamColour('speed', isDark)).toBe(token['stream-speed']);
        expect(chartStreamColour('pace', isDark)).toBe(token['stream-speed']);
        expect(chartStreamColour('gap', isDark)).toBe(token['stream-gap']);
        expect(chartStreamColour('wbal', isDark)).toBe(token['stream-wbal']);
      });

      it('draws elevation and temperature as grey context, its edge carrying the contrast', () => {
        expect(chartStreamColour('elevation', isDark)).toBe(token['stream-context-line']);
        expect(chartStreamColour('temp', isDark)).toBe(token['stream-context-line']);
        expect(chartStreamColour('contextFill', isDark)).toBe(token['stream-context']);
      });

      it('draws grade from the diverging ramp, warm uphill and cool downhill', () => {
        expect(chartStreamColour('grade', isDark)).toBe(token['data-div-warm-2']);
        expect(chartStreamColour('gradeUp', isDark)).toBe(token['data-div-warm-2']);
        expect(chartStreamColour('gradeDown', isDark)).toBe(token['data-div-cool-2']);
      });

      it('keeps the six identity streams apart', () => {
        const identity = (['power', 'heartrate', 'cadence', 'speed', 'gap', 'wbal'] as const).map(
          (stream) => chartStreamColour(stream, isDark)
        );

        expect(new Set(identity).size).toBe(identity.length);
      });

      it('runs the sequential ramp through the five data-seq steps', () => {
        const steps = [1, 2, 3, 4, 5].map((n) => token[`data-seq-${n}` as keyof typeof token]);

        expect(sequentialRamp[theme]).toEqual(steps);
        expect(contributionRamp[theme]).toEqual([token['fill-neutral'], ...steps.slice(0, 4)]);
        expect(bodyDiagram[theme].untrained).toBe(token['fill-neutral']);
      });

      it('runs the activity calendar from the page outwards, each level further from it', () => {
        const page = paletteTextContrast(theme).surfacePage;
        const distance = contributionRamp[theme].map((level) =>
          contrastRatioDataColourTokens(level, page)
        );

        for (let level = 1; level < distance.length; level++) {
          expect(distance[level]).toBeGreaterThan(distance[level - 1]);
        }
      });

      it('runs the diverging ramp from the grey midpoint out to three steps each side', () => {
        expect(divergingRamp[theme]).toEqual({
          cool: [token['data-div-cool-1'], token['data-div-cool-2'], token['data-div-cool-3']],
          mid: token['data-div-mid'],
          warm: [token['data-div-warm-1'], token['data-div-warm-2'], token['data-div-warm-3']],
        });
      });

      it('draws the form zones on the diverging ramp, fresh cool and high risk warm', () => {
        const p = paletteTextContrast(theme);

        expect(p.formTransition).toBe(token['data-div-cool-3']);
        expect(p.formFresh).toBe(token['data-div-cool-1']);
        expect(p.formGreyZone).toBe(token['data-div-mid']);
        expect(p.formOptimal).toBe(token['data-div-warm-1']);
        expect(p.formHighRisk).toBe(token['data-div-warm-3']);
        expect(formZoneColor('transition', isDark)).toBe(token['data-div-cool-3']);
        expect(formZoneColor('fresh', isDark)).toBe(token['data-div-cool-1']);
        expect(formZoneColor('greyZone', isDark)).toBe(token['data-div-mid']);
        expect(formZoneColor('optimal', isDark)).toBe(token['data-div-warm-1']);
        expect(formZoneColor('highRisk', isDark)).toBe(token['data-div-warm-3']);
      });

      it('draws forward and reverse in the direction pair', () => {
        expect(directionPair[theme].forward).toBe(token['direction-forward']);
        expect(directionPair[theme].reverse).toBe(token['direction-reverse']);
      });

      it('gives each sport family its colour and its two fixed sub-shades, other a grey', () => {
        for (const [family, name] of [
          ['Ride', 'ride'],
          ['Winter', 'winter'],
          ['Run', 'run'],
          ['Water', 'water'],
          ['Foot', 'foot'],
          ['Strength', 'strength'],
        ] as const) {
          expect(sportFamilyColours[theme][family]).toEqual([
            token[`sport-${name}`],
            token[`sport-${name}-2`],
            token[`sport-${name}-3`],
          ]);
        }
        expect(sportFamilyColours[theme].Other).toEqual([token['sport-other']]);
      });

      it('draws fitness and fatigue in one hue each on the charts, the home card and the widget', async () => {
        mockScheme = theme;
        const { result } = await renderHook(() => useChartColors());
        const widget = widgetPalette[theme];

        for (const fitness of [
          paletteTextContrast(theme).fitness,
          result.current.fitness,
          summarySeriesColor('fitness', isDark),
          widget.chartFitness,
        ]) {
          expect(fitness).toBe(token['fitness-ctl']);
        }
        for (const fatigue of [
          paletteTextContrast(theme).fatigue,
          result.current.fatigue,
          summarySeriesColor('fatigue', isDark),
          widget.chartFatigue,
          widget.fatigue,
        ]) {
          expect(fatigue).toBe(token['fatigue-atl']);
        }
      });

      it('keeps the fitness and fatigue lines readable on the surfaces and apart from each other', () => {
        const fitness = token['fitness-ctl'];
        const fatigue = token['fatigue-atl'];

        for (const surface of [token['surface-page'], token['surface-raised']]) {
          expect(contrastRatioDataColourTokens(fitness, surface)).toBeGreaterThanOrEqual(3);
          expect(contrastRatioDataColourTokens(fatigue, surface)).toBeGreaterThanOrEqual(3);
        }
        expect(deltaE2000(fitness, fatigue)).toBeGreaterThanOrEqual(25);
        const lightnessGap = Math.abs(oklch(fitness).l - oklch(fatigue).l);
        const chromaGap = Math.abs(oklch(fitness).c - oklch(fatigue).c);
        expect(Math.max(lightnessGap, chromaGap)).toBeGreaterThanOrEqual(0.15);
      });

      it('draws the widget form zones in the theme the widget is in', () => {
        const widget = widgetPalette[theme];

        expect(widget.formHighRisk).toBe(token['data-div-warm-3']);
        expect(summaryFormZoneColor('fresh', isDark)).toBe(token['data-div-cool-1']);
        expect(widget.formFresh).toBe(token['data-div-cool-1']);
        expect(widget.strengthRamp).toEqual(sequentialRamp[theme]);
        expect(widget.bodyFill).toBe(token['fill-neutral']);
      });
    });
  });
});

vaultDescribe('unreadColourKeys', () => {
  beforeAll(() => {
    useVariant('@/shared/app/ThemeProvider', 0);
    useVariant('veloqrs', 0);
    useVariant('@/shared/app', 0);
  });

  /**
   * Scenario: a palette key that no screen draws still reads as a design decision,
   * so the next change is made to it rather than to the role that is actually on
   * screen, and the role check has to account for it.
   *
   * Expected behaviour: the keys with no reader outside the theme are gone from
   * the palettes and from the theme's exports.
   */

  describe('a colour key nothing reads is not in the palette', () => {
    it.each(UNREAD_PALETTE_KEYS)('%s is in neither theme', (key) => {
      expect(Object.keys(palette.colors)).not.toContain(key);
      expect(Object.keys(palette.darkColors)).not.toContain(key);
    });

    it('draws no user location colour on the map layers', () => {
      expect(Object.keys(palette.mapLayerColors)).not.toContain('userLocation');
    });

    it.each(UNREAD_EXPORTS)('%s is not exported', (name) => {
      expect(Object.keys(palette)).not.toContain(name);
      expect(Object.keys(theme)).not.toContain(name);
    });
  });
});

vaultDescribe('uploadStatusTone', () => {
  beforeAll(() => {
    useVariant('@/shared/app/ThemeProvider', 0);
    useVariant('veloqrs', 0);
    useVariant('@/shared/app', 0);
  });

  /**
   * Scenario: a recording's upload chip draws its label in the status colour on a
   * 12 per cent tint of that colour over the theme's surface. Several statuses
   * drew one value in both themes, so the local-only label sat at 2.12:1 on the
   * dark chip and the pending, uploading and failed labels under 4.5:1 on one
   * ground or the other.
   *
   * Expected behaviour: every status label clears 4.5:1 on its own chip, in both
   * themes.
   */

  /** WCAG 2.2 AA for body text; the chip label is not large text. */

  /** Composites a colour, possibly translucent, over an opaque ground. */

  describe.each([
    ['light', false, colors.surface],
    ['dark', true, darkColors.surface],
  ])('the %s upload status chip', (_theme, isDark, surface) => {
    it.each(STATUSES)('draws the %s label at 4.5:1 on its tint', (status) => {
      const { color } = uploadStatusTone(isDark)[status];
      const chip = overUploadStatusTone(colorWithOpacity(color, 0.12), surface);
      expect(
        contrastUploadStatusTone(overUploadStatusTone(color, surface), chip)
      ).toBeGreaterThanOrEqual(AA_TEXT);
    });
  });
});

vaultDescribe('verdictLadder', () => {
  beforeAll(() => {
    useVariant('@/shared/app/ThemeProvider', 0);
    useVariant('veloqrs', 1);
    useVariant('@/shared/app', 1);
  });

  /**
   * Scenario: four palettes each answered good, caution and bad, and one verdict
   * drew from three of them. A section trend was a form zone in the routes
   * banner, a semantic colour in the insight card and an insight icon tone in
   * the generators, so the same judgement arrived in three different greens.
   *
   * Expected behaviour: one ladder owns the verdict rungs. Every rung is drawn
   * as text or an icon, so it clears 4.5:1 against the surface it sits on, the
   * polarity rungs run monotone from negative to positive with a stated
   * separation rather than one chosen by eye, and the neutral rung is grey
   * enough that it can never be read as a polarity.
   */

  /**
   * Every surface a rung is drawn on, not the two the ladder's comment used to
   * name. A verdict is drawn on cards, and a card is `backgroundAlt` in light and
   * `surfaceCard` in dark, both further from the text tone than the two grounds
   * this test used to check, so a rung could clear the bar here and miss it on
   * every card in the app.
   */

  /** The floor the polarity rungs hold between adjacent steps, in both themes. */

  /** Text and icon minimum from WCAG 2.1 AA. */

  /** Distance from grey: the spread between the widest and narrowest channel. */

  describe('verdict ladder', () => {
    it('has one token per rung, in both themes', () => {
      expect(Object.keys(verdict).sort()).toEqual([
        'caution',
        'negative',
        'neutral',
        'positive',
        'record',
      ]);
      for (const rung of Object.values(verdict)) {
        expect(rung.light).toMatch(/^#[0-9A-F]{6}$/i);
        expect(rung.dark).toMatch(/^#[0-9A-F]{6}$/i);
      }
    });

    it.each(['light', 'dark'] as const)(
      'runs monotone from negative to positive in %s',
      (theme) => {
        const luminances = POLARITY.map((rung) =>
          relativeLuminanceVerdictLadder(verdict[rung][theme])
        );
        expect(luminances).toEqual([...luminances].sort((a, b) => a - b));
      }
    );

    it.each(['light', 'dark'] as const)('holds the stated separation per step in %s', (theme) => {
      for (let i = 1; i < POLARITY.length; i += 1) {
        const step = contrastRatioVerdictLadder(
          verdict[POLARITY[i - 1]][theme],
          verdict[POLARITY[i]][theme]
        );
        expect(step).toBeGreaterThanOrEqual(MIN_ADJACENT_CONTRAST);
      }
    });

    it.each([
      ['light', LIGHT_GROUNDS],
      ['dark', DARK_GROUNDS],
    ] as const)('reads as text on every %s surface it is drawn on', (theme, grounds) => {
      for (const [name, rung] of Object.entries(verdict)) {
        for (const ground of grounds) {
          expect(
            `${name} on ${ground}: ${contrastRatioVerdictLadder(rung[theme], ground).toFixed(2)}`
          ).toBe(
            `${name} on ${ground}: ${Math.max(contrastRatioVerdictLadder(rung[theme], ground), MIN_SURFACE_CONTRAST).toFixed(2)}`
          );
        }
      }
    });

    it('keeps the neutral rung grey and every polarity rung coloured', () => {
      expect(chroma(verdict.neutral.light)).toBeLessThanOrEqual(0.05);
      expect(chroma(verdict.neutral.dark)).toBeLessThanOrEqual(0.05);
      for (const rung of POLARITY) {
        expect(chroma(verdict[rung].light)).toBeGreaterThanOrEqual(0.3);
        expect(chroma(verdict[rung].dark)).toBeGreaterThanOrEqual(0.3);
      }
    });

    it('keeps the record rung off the polarity chain', () => {
      const chain = POLARITY.flatMap((rung) => [verdict[rung].light, verdict[rung].dark]);
      expect(chain).not.toContain(verdict.record.light);
      expect(chain).not.toContain(verdict.record.dark);
      expect(verdict.record.dark).toBe(brand.goldLight);
    });

    it('cannot use the light-mode brand gold, which is why the record rung darkens it', () => {
      expect(contrastRatioVerdictLadder(brand.goldDark, LIGHT_SURFACE)).toBeLessThan(
        MIN_SURFACE_CONTRAST
      );
    });
  });

  describe('verdictColor', () => {
    it('resolves every rung to the theme it was asked for', () => {
      for (const [name, rung] of Object.entries(verdict)) {
        expect(verdictColor(name as keyof typeof verdict, false)).toBe(rung.light);
        expect(verdictColor(name as keyof typeof verdict, true)).toBe(rung.dark);
      }
    });
  });

  describe('the trend on a section or route row', () => {
    it('colours a section or route row trend from the ladder, faster being positive', () => {
      expect(rowTrendColor(1, false)).toBe(verdict.positive.light);
      expect(rowTrendColor(-1, false)).toBe(verdict.negative.light);
      expect(rowTrendColor(0, false)).toBe(verdict.neutral.light);
      expect(rowTrendColor(1, true)).toBe(verdict.positive.dark);
      expect(rowTrendColor(-1, true)).toBe(verdict.negative.dark);
    });

    it('gives a missing row trend the neutral rung', () => {
      expect(rowTrendColor(undefined, false)).toBe(verdict.neutral.light);
      expect(rowTrendColor(undefined, true)).toBe(verdict.neutral.dark);
    });

    it('draws a row trend with the glyph its rung is coloured from', () => {
      expect(rowTrendIcon(0.4)).toBe('trending-up');
      expect(rowTrendIcon(-2)).toBe('trending-down');
      expect(rowTrendIcon(0)).toBe('minus');
      expect(rowTrendIcon(undefined)).toBe('minus');
    });
  });

  describe('the surfaces that used to answer from their own palette', () => {
    const sectionTrend = (trend: number): SectionTrendData => ({
      sectionId: `s${trend}`,
      sectionName: 'Col du Test',
      trend,
      medianRecentSecs: 600,
      bestTimeSecs: 540,
      traversalCount: 20,
    });

    it('keeps both trend directions on the summary rows', () => {
      const insights = generateSectionTrendInsights(
        [sectionTrend(1), sectionTrend(-1)],
        new Set(),
        1_700_000_000_000,
        ((key: string) => key) as never
      );

      expect(insights).toHaveLength(1);
      expect(insights[0].supportingData?.sections?.map((section) => section.trend)).toEqual([
        1, -1,
      ]);
    });

    it('gives a chip fill the same hue as its text, at a readable weight', () => {
      for (const rung of POLARITY) {
        for (const isDark of [false, true]) {
          const text = verdictColor(rung, isDark);
          expect(verdictFill(rung, isDark)).toBe(`${text}18`);
          expect(verdictFill(rung, isDark, true)).toBe(`${text}26`);
        }
      }
    });

    it('resolves an insight tone through the ladder, and the two non-judgements through the link and warning roles', () => {
      for (const rung of POLARITY) {
        expect(insightToneColor(rung, false)).toBe(verdictColor(rung, false));
        expect(insightToneColor(rung, true)).toBe(verdictColor(rung, true));
      }
      expect(insightToneColor('info', false)).toBe(colors.actionLink);
      expect(insightToneColor('info', true)).toBe(darkColors.actionLink);
      expect(insightToneColor('opportunity', false)).toBe(colors.warningText);
      expect(insightToneColor('opportunity', true)).toBe(darkColors.warningText);
    });

    // The pill is a solid with white text, which is the opposite of what the
    // ladder's tones are sized for, so it takes the darker tone in both themes.
    it('carries white text on the declining pill at AA', () => {
      expect(contrastRatioVerdictLadder(verdict.negative.light, '#FFFFFF')).toBeGreaterThanOrEqual(
        MIN_SURFACE_CONTRAST
      );
    });

    it('carries white text on the improving pill at AA', () => {
      expect(contrastRatioVerdictLadder(verdict.positive.light, '#FFFFFF')).toBeGreaterThanOrEqual(
        MIN_SURFACE_CONTRAST
      );
    });
  });
});

vaultDescribe('mapCasing', () => {
  beforeAll(() => {
    useVariant('@/shared/app/ThemeProvider', 0);
    useVariant('veloqrs', 1);
    useVariant('@/shared/app', 0);
  });

  describe('map casing', () => {
    it('is not a literal colour beside the palette role', () => {
      expect(Object.keys(mapLayerColors)).not.toContain('casing');
    });

    it.each(bases)('draws every casing layer from the %s base role', (base) => {
      const palette = mapPalette(base);
      const casings = buildPreviewLayers(palette, false, true).filter((l) =>
        l.id.endsWith('-casing')
      );
      expect(casings.length).toBeGreaterThan(0);
      for (const casing of casings) {
        expect(casing.paint?.['line-color']).toBe(palette.casing);
      }
    });

    it.each(bases)('draws the home stroke and dropped sections from the %s base role', (base) => {
      const palette = mapPalette(base);
      const home = homeRadiusLayers(palette).find((l) => l.id === 'home-point');
      expect(home?.paint?.['circle-stroke-color']).toBe(palette.casing);
      expect(groupingLayerPaint(palette).dropped.colour).toBe(palette.casing);
    });

    it.each(bases)('draws the preview area outline from the %s base role', (base) => {
      const palette = mapPalette(base);
      const outline = buildPreviewLayers(palette, false, true).find(
        (l) => l.id === 'preview-area-line'
      );
      expect(outline?.paint?.['line-color']).toBe(palette.casing);
    });
  });
});

describe('storagePalette', () => {
  /**
   * Scenario: each storage category keeps one hue in the breakdown bar and its
   * key, and the grey for the remainder is the only neutral.
   *
   * Expected behaviour: every value is a mark that clears 3:1 on the card
   * surface of its own theme, the seven are distinct within a theme, and none
   * repeats a sport family, zone or verdict value.
   */
  const THEMES = ['light', 'dark'] as const;

  vaultIt.each(THEMES)('clears 3:1 as a mark on the card surface, %s', (theme) => {
    const card = (theme === 'light' ? colors : darkColors).surfaceRaised;
    for (const value of Object.values(storagePalette[theme])) {
      expect(contrastRatio(value, card)).toBeGreaterThanOrEqual(BARS.mark);
    }
  });

  vaultIt.each(THEMES)('has seven distinct values, %s', (theme) => {
    const values = Object.values(storagePalette[theme]).map((v) => v.toLowerCase());
    expect(values).toHaveLength(7);
    expect(new Set(values).size).toBe(7);
  });

  vaultIt.each(THEMES)('repeats no sport family, zone or verdict value, %s', (theme) => {
    const zones = theme === 'light' ? zoneColorsLight : zoneColorsDark;
    const taken = new Set(
      [
        ...Object.values(sportFamilyColours[theme]).flat(),
        ...Object.values(zones).flat(),
        ...Object.values(verdict).map((rung) => rung[theme]),
      ].map((v) => String(v).toLowerCase())
    );
    for (const value of Object.values(storagePalette[theme])) {
      expect(taken.has(value.toLowerCase())).toBe(false);
    }
  });
});
