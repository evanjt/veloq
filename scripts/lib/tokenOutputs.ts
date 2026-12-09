/**
 * The generated tables, rendered from the token file in one place so the generator and the
 * test that holds them to the file render the same thing.
 */

import {
  renderAppColours,
  renderCss,
  renderRustHeatPalettes,
  renderTypeScript,
  resolveColourTokens,
  roleColours,
  type HeatPalette,
  type RoleMap,
} from './colourTokens';
import type { FlatTokenFile, NamedValue, ThemedValue } from '../../src/theme/tokenFile';

export const OUT_TS = 'src/theme/colourTokens.generated.ts';
export const OUT_RUST = 'modules/veloqrs/rust/veloqrs/src/heatmap_ramp.rs';
export const OUT_APP = 'src/theme/appColours.json';
export const OUT_CSS = 'web/connect/tokens.generated.css';
export const OUT_THEME = 'src/theme/tokens.generated.ts';
export const OUT_WEB = 'web/connect/ui/webTokens.generated.ts';

// The page's faces are the app's own TrueType files, reached from web/connect/. The stylesheet
// names each as WOFF2, which `scripts/build-connect-page.mjs` writes from the TrueType file at
// build time, so the app's files are never changed and the page loads the smaller encoding.
export const FONT_FACES = [
  {
    family: 'Manrope',
    weight: 400,
    url: '../../assets/fonts/Manrope-Regular.woff2',
    format: 'woff2',
  },
  {
    family: 'Manrope',
    weight: 600,
    url: '../../assets/fonts/Manrope-SemiBold.woff2',
    format: 'woff2',
  },
  { family: 'Manrope', weight: 700, url: '../../assets/fonts/Manrope-Bold.woff2', format: 'woff2' },
];

// The engine stores one heatmap tile set and serves it to each base map in that
// base's own heat steps, swapping only the tile's palette. Satellite imagery is
// any colour under a trail, so that base rings its heat in a dark halo.
export const HEAT_PALETTES: HeatPalette[] = (['light', 'dark', 'satellite'] as const).map(
  (base) => ({
    base,
    steps: [1, 2, 3, 4, 5].map((step) => `map-${base}-heat-${step}`),
    ...(base === 'satellite' && { halo: 'neutral-950' }),
  })
);

// The section hues and their inks are read by sectionPalette and sectionNumberInk in colors.ts,
// which hold them outside the interface palette.
export const SECTION_TOKENS = [1, 2, 3, 4, 5].flatMap((n) => [`section-${n}`, `section-${n}-ink`]);

// Native code draws these before any JavaScript runs: the adaptive icon, the
// splash and the notification accent, through app.config.js and the icon generator.
// The brand ground is a blue-600 to blue-700 gradient under a gold-300 to
// gold-400 mark. Native grounds take one flat colour, so they take the
// gradient's first stop.
export const APP_COLOURS: Record<string, string> = {
  appColour: 'blue-600',
  appColourDeep: 'blue-700',
  markGold: 'gold-300',
  markGoldDeep: 'gold-400',
  notificationAccent: 'blue-600',
};

// The steps `brand` in colors.ts reads straight from the tokens.
export const BRAND_TOKENS = [
  'blue-300',
  'blue-400',
  'blue-500',
  'blue-550',
  'blue-600',
  'blue-700',
  'gold-300',
  'gold-400',
  'gold-500',
];

const BARE_KEY = /^[A-Za-z_$][\w$]*$/;
const key = (name: string) => (BARE_KEY.test(name) ? name : `'${name}'`);

/** A length, duration or count as React Native takes it: `16px` and `250ms` are 16 and 250. */
export function tokenNumber(token: NamedValue): number {
  const match = /^(-?\d*\.?\d+)(px|ms)?$/.exec(token.value.trim());
  if (!match) throw new Error(`token ${token.name} is ${token.value}, not a number`);
  return Number(match[1]);
}

function numbers(name: string, doc: string, tokens: NamedValue[]): string {
  const rows = tokens.map((t) => `  ${key(t.name)}: ${tokenNumber(t)},`).join('\n');
  return `/** ${doc} */\nexport const ${name} = {\n${rows}\n} as const;\n`;
}

const THEMES = ['light', 'dark'] as const;
const REF = /^\{([a-z]+)\.([a-z0-9-]+)\}$/;

/**
 * A themed value as the app takes it. A colour resolves to the colour itself, a length or alpha
 * to a number, and a shadow to the name of the core shadow token it names.
 */
function themedValue(
  file: FlatTokenFile,
  token: ThemedValue,
  theme: (typeof THEMES)[number],
  colours: () => Record<string, Record<string, string>>
): string | number {
  const text = token.value[theme];
  const [, group, name] = REF.exec(text.trim()) ?? [];
  if (group === undefined || name === undefined) {
    if (token.type === 'color' || token.type === 'shadow') return text;
    return tokenNumber({ name: token.name, value: text });
  }
  if (group === 'color') {
    const colour = colours()[theme]?.[name];
    if (colour === undefined)
      throw new Error(`token ${token.name} names {color.${name}}, which is not a token`);
    return colour;
  }
  const family = (file as unknown as Record<string, { tokens?: NamedValue[] } | undefined>)[group];
  const target = family?.tokens?.find((t) => t.name === name);
  if (!target)
    throw new Error(`token ${token.name} names {${group}.${name}}, which is not a token`);
  return group === 'shadow' ? target.name : tokenNumber(target);
}

function themedTable(file: FlatTokenFile): string {
  let resolved: Record<string, Record<string, string>> | undefined;
  const colours = () => (resolved ??= resolveColourTokens(file));
  const sets = THEMES.map((theme) => {
    const rows = file.themed.tokens
      .map((token) => {
        const value = themedValue(file, token, theme, colours);
        return `    ${key(token.name)}: ${typeof value === 'number' ? value : `'${value}'`},`;
      })
      .join('\n');
    return `  ${theme}: {\n${rows}\n  },`;
  });
  return `/** Values that differ by theme, aliases resolved: a shadow is the core token it names. */\nexport const themedTokens = {\n${sets.join('\n')}\n} as const;\n`;
}

/**
 * `src/theme/tokens.generated.ts`: every family the app's theme files read, as numbers keyed by
 * token name. The theme files keep their own names and read their values from here.
 */
export function renderThemeTokens(file: FlatTokenFile): string {
  const curves = file.easing.tokens
    .map((t) => {
      if (!t.curve || t.curve.length !== 4) throw new Error(`token ${t.name} has no curve`);
      return `  ${key(t.name)}: [${t.curve.join(', ')}],`;
    })
    .join('\n');
  const styles = file.type.groups
    .flatMap((group) => group.styles)
    .map((style) => {
      const fields = [
        `fontSize: ${Number.parseFloat(style.fontSize)}`,
        `lineHeight: ${Number.parseFloat(style.lineHeight)}`,
        `fontWeight: '${style.fontWeight}'`,
        ...(style.letterSpacing !== undefined
          ? [`letterSpacing: ${Number.parseFloat(style.letterSpacing)}`]
          : []),
      ];
      return `  ${key(style.name)}: { ${fields.join(', ')} },`;
    })
    .join('\n');
  return [
    `// ${'GENERATED by scripts/gen-colour-tokens.ts from src/theme/tokens.json. Do not edit.'} Run: npm run gen:colour-tokens\n`,
    numbers('spacingTokens', 'Spacing, in points.', file.spacing.tokens),
    numbers('radiusTokens', 'Corner radii, in points.', file.radius.tokens),
    numbers(
      'sizeTokens',
      'Control heights, tap targets and fixed sizes, in points.',
      file.size.tokens
    ),
    numbers('iconTokens', 'Icon sizes, in points.', file.icon.tokens),
    numbers('strokeTokens', 'Border and line widths, in points.', file.stroke.tokens),
    numbers('opacityTokens', 'The alpha ladder.', file.opacity.tokens),
    numbers('layerTokens', 'The layer scale, as zIndex.', file.layer.tokens),
    numbers('durationTokens', 'Motion durations, in milliseconds.', file.duration.tokens),
    `/** Motion curves, as cubic bezier control points. */\nexport const easingTokens = {\n${curves}\n} as const;\n`,
    `/** The type scale: size and line height in points, weight as the face's weight name. */\nexport const typeTokens = {\n${styles}\n} as const;\n`,
    themedTable(file),
  ].join('\n');
}

/**
 * `web/connect/ui/webTokens.generated.ts`: the web group of the token file, which is all the
 * page's component kit reads of it, so the page carries that group and not the whole file.
 */
export function renderWebTokens(file: FlatTokenFile): string {
  return [
    `// GENERATED by scripts/gen-colour-tokens.ts from src/theme/tokens.json. Do not edit. Run: npm run gen:colour-tokens\n`,
    `import type { FlatTokenFile } from '../../../src/theme/tokenFile';\n`,
    `/** The web group of the token file: type styles, sizes, radii, spacing, layout and breakpoints. */\nexport const webTokens: FlatTokenFile['web'] = ${JSON.stringify(file.web, null, 2)};\n`,
  ].join('\n');
}

/** Every generated table, by repository path, as the token file renders it. */
export function renderOutputs(file: FlatTokenFile, map: RoleMap): Record<string, string> {
  const resolved = resolveColourTokens(file);
  const roles = roleColours(resolved, map);
  return {
    [OUT_TS]: renderTypeScript(resolved, roles),
    [OUT_RUST]: renderRustHeatPalettes(resolved, HEAT_PALETTES),
    [OUT_APP]: renderAppColours(resolved, APP_COLOURS),
    [OUT_CSS]: renderCss(file, resolved, roles, FONT_FACES),
    [OUT_THEME]: renderThemeTokens(file),
    [OUT_WEB]: renderWebTokens(file),
  };
}
