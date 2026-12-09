#!/usr/bin/env node
// The connect page draws from the app's design tokens, which
// `scripts/gen-colour-tokens.ts` writes to `web/connect/tokens.generated.css`.
// A colour, or a length in a spacing, radius, border or font-size property, written
// into any other stylesheet under `web/connect/` is a second copy of a token and
// drifts from the app. Read the variable instead. The page's type, density and layout come
// from the `web` scale (`--web-*`), never the phone's `--type-*`, `--radius-*` or `--size-*` roles, a pixel length in any property, and every `var()` names
// a custom property the generated file or a stylesheet defines. A media or container query breaks
// at a breakpoint token's rem width. A `z-index` is a rung of the
// layer scale in `src/theme/tokens.json`, read as `var(--layer-*)`, never a number. A `font-weight`
// names a weight a loaded face declares, since the browser draws any other at the nearest face.

import { indexedSources, refuseEmptyListing } from './lib/indexedSources.mjs';

const rootFlag = process.argv.indexOf('--root');
const root = rootFlag === -1 ? process.cwd() : process.argv[rootFlag + 1];

const GENERATED = 'web/connect/tokens.generated.css';
const COLOUR_FUNCTION = /\b(?:rgba?|hsla?|hwb|oklch|oklab|lab|lch|color)\(/;
const COLOUR_HEX = /#[0-9a-fA-F]{3,8}\b/;
const NAMED_COLOURS = new Set(
  (
    'aliceblue antiquewhite aqua aquamarine azure beige bisque black blanchedalmond blue blueviolet ' +
    'brown burlywood cadetblue chartreuse chocolate coral cornflowerblue cornsilk crimson cyan ' +
    'darkblue darkcyan darkgoldenrod darkgray darkgreen darkgrey darkkhaki darkmagenta ' +
    'darkolivegreen darkorange darkorchid darkred darksalmon darkseagreen darkslateblue ' +
    'darkslategray darkslategrey darkturquoise darkviolet deeppink deepskyblue dimgray dimgrey ' +
    'dodgerblue firebrick floralwhite forestgreen fuchsia gainsboro ghostwhite gold goldenrod gray ' +
    'green greenyellow grey honeydew hotpink indianred indigo ivory khaki lavender lavenderblush ' +
    'lawngreen lemonchiffon lightblue lightcoral lightcyan lightgoldenrodyellow lightgray ' +
    'lightgreen lightgrey lightpink lightsalmon lightseagreen lightskyblue lightslategray ' +
    'lightslategrey lightsteelblue lightyellow lime limegreen linen magenta maroon ' +
    'mediumaquamarine mediumblue mediumorchid mediumpurple mediumseagreen mediumslateblue ' +
    'mediumspringgreen mediumturquoise mediumvioletred midnightblue mintcream mistyrose moccasin ' +
    'navajowhite navy oldlace olive olivedrab orange orangered orchid palegoldenrod palegreen ' +
    'paleturquoise palevioletred papayawhip peachpuff peru pink plum powderblue purple ' +
    'rebeccapurple red rosybrown royalblue saddlebrown salmon sandybrown seagreen seashell sienna ' +
    'silver skyblue slateblue slategray slategrey snow springgreen steelblue tan teal thistle ' +
    'tomato turquoise violet wheat white whitesmoke yellow yellowgreen'
  ).split(' ')
);
const QUOTED_NAME = /(['"`])([a-z]+)\1/g;
const hasColourLiteral = (text) => COLOUR_HEX.test(text) || COLOUR_FUNCTION.test(text);
// A quoted colour name that is the value of a colour-bearing key: `'line-color': 'orange'`.
const COLOUR_KEY = /(?:color|fill|stroke|background|shadow)['"]?\s*[:=]\s*$/i;
const namedColourProperty = (text) =>
  [...text.matchAll(QUOTED_NAME)].some(
    (match) => NAMED_COLOURS.has(match[2]) && COLOUR_KEY.test(text.slice(0, match.index))
  );
const CSS_VALUE_COLOUR = (value) =>
  hasColourLiteral(value) ||
  value
    .replace(/var\([^)]*\)/g, '')
    .split(/[\s,]+/)
    .some((word) => NAMED_COLOURS.has(word.toLowerCase()));
const PHONE_ROLE = /^--(radius|size|space|screen-padding|card-padding|card-margin)(-|$)/;
// A length is rem so it follows the reader's text size and zoom. A hairline stays one pixel, and
// a media or container query condition is checked against the breakpoint tokens below.
const PIXELS = /(?<![\w.])-?\d*\.?\d+px\b/g;
const isHairline = (length) => /^-?1px$/.test(length);
const hasPixelLength = (value) => (value.match(PIXELS) ?? []).some((px) => !isHairline(px));
const AT_QUERY = /^\s*@(media|container|supports)\b/;
// A media or container query breaks at a `--web-breakpoint-*` width, written in rem because a
// query cannot read a custom property. A pixel width stays put when the reader raises the text
// size, so the layout breaks at a width the text no longer fits.
const SIZE_QUERY = /^\s*@(media|container)\b/;
const QUERY_LENGTH = /(?<![\w.-])(\d*\.?\d+)(px|r?em)\b/g;
// A duration, an easing and a shadow are rungs of the motion and elevation scales in
// `src/theme/tokens.json`, read as `var(--duration-*)`, `var(--easing-*)` and `var(--shadow-*)`;
// a duration and an easing are read only by the motion block below.
// An inset edge (a zone strip, a ring drawn from the stroke scale) is not elevation.
const MOTION_PROPERTY = /^(transition|animation)(-duration|-delay|-timing-function)?$/;
// The motion block is the one stylesheet that reads the scale: it maps each kind of change to a
// `--motion-*` property, and every other stylesheet's transition or animation reads only those.
const MOTION_BLOCK = 'web/connect/ui/motion.css';
const MOTION_READ = /var\(\s*(--[A-Za-z0-9_-]+)/g;
const outsideMotionBlock = (value) =>
  [...value.matchAll(MOTION_READ)].some((read) => !read[1].startsWith('--motion-'));
const MOTION_LITERAL =
  /(?<![\w.-])-?\d*\.?\d+m?s\b|\bcubic-bezier\(|\bsteps\(|\b(?:ease|ease-in|ease-out|ease-in-out|linear)\b/;
const isShadowLiteral = (value) => {
  const bare = value.replace(/var\([^)]*\)/g, 'var').trim();
  return !/^(none|var)(\s*,\s*var)*$/.test(bare) && !/^inset\b/.test(bare) && bare !== '';
};
const LAYER_READ = /^var\(\s*--layer-[A-Za-z0-9_-]+\s*\)$/;
// The kit's palette shades, `--mantine-color-<colour>-<shade>` and the white and black pair. The
// provider writes them at run time from the colour ramps in `web/connect/ui/theme.ts`, which read
// the generated tokens, so no stylesheet under `web/connect` declares them. The provider test
// `connectWebFoundations.test.tsx` checks that each one a page reads is set.
const KIT_PALETTE = /^--mantine-color-/;

const sources = indexedSources(root, ['web/connect']);
refuseEmptyListing(sources, 'Connect page stylesheet guard');

const stylesheets = [...sources].filter(([file]) => file.endsWith('.css'));
const scripts = [...sources].filter(([file]) => /\.tsx?$/.test(file) && !file.endsWith('.d.ts'));
const defined = new Set();
for (const [, bytes] of stylesheets) {
  for (const match of bytes.toString('utf8').matchAll(/(--[A-Za-z0-9_-]+)\s*:/g))
    defined.add(match[1]);
}

const breakpoints = new Set();
for (const [, bytes] of stylesheets) {
  for (const match of bytes
    .toString('utf8')
    .matchAll(/--web-breakpoint-[A-Za-z0-9_-]+\s*:\s*([0-9.]+rem)\s*;/g))
    breakpoints.add(match[1]);
}

// A size set from script follows the root font size too: a numeric `width` or `height` prop on a
// component is a pixel length, and a window width compared with a literal puts a breakpoint in
// pixels. A bitmap's own resolution (a `canvas`) is not a length and stays.
const PIXEL_PROP = /\b(?:width|height|minWidth|maxWidth|defaultWidth)=\{\s*-?\d*\.?\d+\s*\}/;
const WIDTH_LITERAL =
  /\b(?:innerWidth|width)\s*[<>]=?\s*\d{3,}|\b\d{3,}\s*[<>]=?\s*(?:window\.)?(?:innerWidth|width)\b/;
const CANVAS_TAG = /<canvas\b/;

// A `--web-*` property is the web scale, and the generated file is its only owner: a page that
// defines one of its own is a second copy of a token.
const generatedText = sources.get(GENERATED)?.toString('utf8');
const webTokens = new Set(
  generatedText === undefined
    ? []
    : [...generatedText.matchAll(/(--web-[A-Za-z0-9_-]+)\s*:/g)].map((match) => match[1])
);
const unknownWebToken = (name) =>
  generatedText !== undefined && name.startsWith('--web-') && !webTokens.has(name);

// The weights the generated file's `@font-face` rules load. A weight the page asks for that no
// face declares is drawn at the nearest face the browser has.
const loadedWeights = new Set(
  generatedText === undefined
    ? []
    : [...generatedText.matchAll(/@font-face\s*\{[^}]*?font-weight:\s*(\d+)/g)].map((match) =>
        Number(match[1])
      )
);
const FONT_WEIGHT_KEYWORDS = new Map([
  ['normal', 400],
  ['bold', 700],
]);
const CSS_WIDE_KEYWORD = /^(inherit|initial|unset|revert|revert-layer)$/;
// A `var()` is read by the token contract test, which checks the value it resolves to; a fallback
// inside it is checked here.
function fontWeightLoaded(value) {
  const text = value.replace(/\s*!important\s*$/, '').trim();
  if (CSS_WIDE_KEYWORD.test(text)) return true;
  if (text.startsWith('var(')) {
    const fallback = /^var\(\s*--[A-Za-z0-9_-]+\s*,\s*(.+)\)$/.exec(text);
    return fallback === null || fontWeightLoaded(fallback[1]);
  }
  const weight = FONT_WEIGHT_KEYWORDS.get(text) ?? Number(text);
  return loadedWeights.has(weight);
}

const failures = [];
for (const [file, bytes] of stylesheets) {
  if (file === GENERATED) continue;
  const lines = bytes.toString('utf8').split('\n');
  lines.forEach((line, index) => {
    if (SIZE_QUERY.test(line)) {
      for (const [length, , unit] of line.matchAll(QUERY_LENGTH)) {
        if (unit === 'px') failures.push(`${file}:${index + 1} a pixel breakpoint ${length}`);
        else if (!breakpoints.has(length))
          failures.push(`${file}:${index + 1} a breakpoint ${length} that is no token`);
      }
    }
    if (AT_QUERY.test(line)) return;
    for (const read of line.matchAll(/var\(\s*(--[A-Za-z0-9_-]+)/g)) {
      const name = read[1];
      if (name.startsWith('--type-'))
        failures.push(`${file}:${index + 1} reads the phone type role ${name}`);
      else if (PHONE_ROLE.test(name))
        failures.push(`${file}:${index + 1} reads the phone role ${name}`);
      else if (unknownWebToken(name))
        failures.push(`${file}:${index + 1} reads ${name}, which the token file does not define`);
      else if (!defined.has(name) && !KIT_PALETTE.test(name))
        failures.push(`${file}:${index + 1} reads ${name}, which nothing defines`);
    }
    // Every declaration on the line, not only the first.
    const body = line.includes('{') ? line.slice(line.indexOf('{') + 1) : line;
    for (const part of body.split(';')) {
      const declaration = /^\s*([a-z0-9-]+)\s*:\s*([^;}]*)/.exec(part);
      if (!declaration) continue;
      if (declaration[1] === 'z-index' && !LAYER_READ.test(declaration[2].trim())) {
        failures.push(`${file}:${index + 1} a z-index literal`);
      } else if (
        MOTION_PROPERTY.test(declaration[1]) &&
        MOTION_LITERAL.test(declaration[2].replace(/var\([^)]*\)/g, ''))
      ) {
        failures.push(`${file}:${index + 1} a motion literal in ${declaration[1]}`);
      } else if (
        MOTION_PROPERTY.test(declaration[1]) &&
        file !== MOTION_BLOCK &&
        outsideMotionBlock(declaration[2])
      ) {
        failures.push(`${file}:${index + 1} a motion value outside the motion block`);
      } else if (declaration[1] === 'box-shadow' && isShadowLiteral(declaration[2])) {
        failures.push(`${file}:${index + 1} a shadow literal`);
      } else if (
        declaration[1] === 'font-weight' &&
        generatedText !== undefined &&
        !fontWeightLoaded(declaration[2])
      ) {
        failures.push(
          `${file}:${index + 1} a font weight ${declaration[2].trim()} that no loaded face declares`
        );
      } else if (CSS_VALUE_COLOUR(declaration[2])) {
        failures.push(`${file}:${index + 1} a colour literal`);
      } else if (hasPixelLength(declaration[2])) {
        failures.push(`${file}:${index + 1} a pixel length in ${declaration[1]}`);
      }
    }
  });
}

// A colour in TypeScript is a token read or a value resolved from the token file.
const tokenNames = new Set();
const generated = sources.get(GENERATED);
if (generated)
  for (const match of generated.toString('utf8').matchAll(/(--colour-[A-Za-z0-9_-]+)\s*:/g))
    tokenNames.add(match[1]);
// True when the line sits inside an opening `<canvas` tag: a bitmap's resolution, not a length.
function inCanvasTag(lines, index) {
  for (let at = index; at >= 0 && index - at < 8; at -= 1) {
    if (CANVAS_TAG.test(lines[at])) return true;
    if (/>\s*$/.test(lines[at]) && at !== index) return false;
  }
  return false;
}

for (const [file, bytes] of scripts) {
  const lines = bytes.toString('utf8').split('\n');
  lines.forEach((line, index) => {
    if (/^\s*(\/\/|\*|\/\*)/.test(line)) return;
    const code = line.replace(/\s\/\/ .*$/, '');
    if (PIXEL_PROP.test(code) && !inCanvasTag(lines, index))
      failures.push(`${file}:${index + 1} a pixel size prop`);
    if (WIDTH_LITERAL.test(code))
      failures.push(`${file}:${index + 1} a window width compared with a literal`);
    if (hasColourLiteral(code) && !/^\s*import /.test(code))
      failures.push(`${file}:${index + 1} a colour literal`);
    else if (namedColourProperty(code)) failures.push(`${file}:${index + 1} a named colour`);
    for (const read of code.matchAll(/(--web-[A-Za-z0-9_-]+)/g))
      if (unknownWebToken(read[1]))
        failures.push(
          `${file}:${index + 1} reads ${read[1]}, which the token file does not define`
        );
    for (const read of code.matchAll(/['"`](--colour-[A-Za-z0-9_-]+)['"`]/g))
      if (generated && !tokenNames.has(read[1]))
        failures.push(
          `${file}:${index + 1} reads ${read[1]}, which the token file does not define`
        );
  });
}

if (failures.length > 0) {
  console.error(`The connect page's stylesheets carry token values: ${failures.length}.\n`);
  for (const f of failures) console.error(`  ${f}`);
  console.error('\nRead a custom property from web/connect/tokens.generated.css, or add the');
  console.error('token to src/theme/tokens.json and run: npm run gen:colour-tokens');
  console.error(
    'A size set from script is rem: a Sparkline reads SPARK_HEIGHT, a SplitPane takes *Rem props,'
  );
  console.error('and a window width is divided by the root font size before it is compared.');
  console.error('A z-index reads a layer rung, as var(--layer-sticky) or var(--layer-overlay).');
  console.error('A media or container query breaks at a --web-breakpoint-* width, in rem.');
  console.error('A font weight is one a loaded @font-face declares, as var(--web-type-*-weight).');
  process.exit(1);
}

console.log('Connect page stylesheet guard: every colour and length reads a token.');
