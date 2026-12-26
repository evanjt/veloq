// Every style property class the app sets, the token in `src/theme` that owns
// it, and the guard that refuses a value written by hand.
//
// The guards were added one slice at a time, each by the work that needed it,
// so nothing listed the whole set or noticed a class nobody owned: weight, line
// height, border width, stroke width, icon size, layer and motion were all
// written as literals at hundreds of sites with no owner and no guard. This
// table is the set. `check-style-owners.mjs` reads every style key the app
// sets and fails on one this table does not place, so a new class cannot
// arrive unowned, and `lint-style-literals.mjs --class <name>` is the guard
// for each class the ESLint scale rules do not already hold.
//
// A class with no `owner` yet is held by its guard alone: the count of its
// literals only falls, and the token that replaces them lands with the sweep.

import { posix } from 'node:path';

import ts from 'typescript';

/**
 * @typedef {object} StyleClass
 * @property {string} name the class, as `--class` takes it
 * @property {string[]} keys the style keys, props and calls it covers
 * @property {string[]} owner the `src/theme` exports that own it, empty when none does yet
 * @property {string | null} guard a `scripts/run-guards.mjs` guard, `eslint:<selector const>`,
 *   or null when the owner alone holds it
 * @property {string} instead what the guard tells an author to write instead
 * @property {string} [baseline] the ratchet file the class's counts are held in, under
 *   `scripts/baselines/`, when it is not the shared `style-literal-baseline.json`
 */

/**
 * The keys that size or place an element by a length: its extent, its least and most extent, and
 * its offsets. A shared size (an icon tile, an avatar, a dot, a handle) is a token; a size only
 * one component draws is listed in `scripts/style-size-geometry.json` with its reason.
 */
const SIZE_KEYS = new Set([
  'width',
  'height',
  'minWidth',
  'maxWidth',
  'minHeight',
  'maxHeight',
  'top',
  'right',
  'bottom',
  'left',
  'start',
  'end',
  'inset',
]);

const BORDER_COLOUR_SIDES = ['Top', 'Bottom', 'Left', 'Right', 'Start', 'End'];
const BORDER_WIDTH_KEYS = new Set([
  'borderWidth',
  ...BORDER_COLOUR_SIDES.map((side) => `border${side}Width`),
]);

/** @type {StyleClass[]} */
export const STYLE_CLASSES = [
  {
    name: 'colour',
    keys: [
      'color',
      'backgroundColor',
      'borderColor',
      ...BORDER_COLOUR_SIDES.map((side) => `border${side}Color`),
      'shadowColor',
      'textShadowColor',
      'textDecorationColor',
      'tintColor',
      'overlayColor',
      'placeholderTextColor',
    ],
    owner: ['colors', 'darkColors'],
    guard: 'eslint:hexSelector',
    instead: 'a colour token from src/theme',
  },
  {
    name: 'font-size',
    keys: ['fontSize'],
    owner: ['typography'],
    guard: 'eslint:fontSizeSelector',
    instead: 'a typography role',
  },
  {
    name: 'font-weight',
    keys: ['fontWeight'],
    owner: ['typography'],
    guard: 'lint:style-literals',
    catches:
      'a font weight written by hand instead of read from a typography role, or a weight of 500, which a platform with static font files draws as 400 or 600',
    instead: 'spread a typography role, which carries its weight',
  },
  {
    name: 'line-height',
    keys: ['lineHeight'],
    owner: ['typography'],
    guard: 'lint:style-literals',
    catches:
      'a line height written by hand, which drifts from the size it was paired with in the typography role',
    instead: 'spread a typography role, which carries its line height',
  },
  {
    name: 'letter-spacing',
    keys: ['letterSpacing'],
    owner: ['typography'],
    guard: 'lint:style-literals',
    catches: 'tracking written by hand instead of read from a typography role',
    instead: 'spread a typography role, which carries its tracking',
  },
  {
    name: 'font-family',
    keys: ['fontFamily'],
    owner: ['typography'],
    guard: 'lint:style-literals',
    catches: 'a font family named in a component, which bypasses the type scale and a font change',
    instead: 'spread a typography role, which carries its family',
  },
  {
    name: 'font-style',
    keys: ['fontStyle'],
    owner: [],
    guard: 'eslint:italicSelector',
    instead: 'secondary text colour or an icon: the app draws no italic',
  },
  {
    name: 'font-variant',
    keys: ['fontVariant'],
    owner: ['typography'],
    guard: null,
    instead: 'a numeric typography role, which carries tabular figures',
  },
  {
    name: 'spacing',
    keys: [
      'padding',
      'margin',
      ...['Top', 'Bottom', 'Left', 'Right', 'Horizontal', 'Vertical', 'Start', 'End'].flatMap(
        (side) => [`padding${side}`, `margin${side}`]
      ),
      'gap',
      'rowGap',
      'columnGap',
    ],
    owner: ['spacing'],
    guard: 'eslint:spacingSelector',
    instead: 'a spacing token',
  },
  {
    name: 'radius',
    keys: [
      'borderRadius',
      ...['Top', 'Bottom'].flatMap((v) =>
        ['Left', 'Right', 'Start', 'End'].map((h) => `border${v}${h}Radius`)
      ),
    ],
    owner: ['layout'],
    guard: 'eslint:radiusSelector',
    instead: 'a layout.borderRadius* token',
  },
  {
    name: 'layout-constant',
    keys: [],
    owner: ['layout', 'spacing'],
    guard: 'lint:style-literals',
    catches:
      'a gap, radius, padding or margin constant set to a bare number, which the scale rules that read style properties do not see',
    instead: 'a layout, spacing or stroke token from src/theme, not a constant holding the number',
  },
  {
    name: 'border-width',
    keys: [...BORDER_WIDTH_KEYS],
    owner: ['stroke'],
    guard: 'lint:style-literals',
    catches: 'a border or rule width written by hand, a fourth hairline weight nobody chose',
    instead: 'stroke.hairline, stroke.one, stroke.two or stroke.three, or 0 for none',
  },
  {
    name: 'stroke-width',
    keys: ['strokeWidth'],
    owner: [],
    guard: 'lint:style-literals',
    catches:
      'a chart or glyph stroke width written by hand, so two charts draw the same line at two weights',
    instead: 'a named stroke from src/theme',
  },
  {
    name: 'icon-size',
    keys: ['size'],
    owner: [],
    guard: 'lint:style-literals',
    catches: 'an icon drawn at a size written by hand, off the icon ladder',
    instead: 'an icon size from src/theme',
  },
  {
    name: 'shadow',
    keys: [
      'elevation',
      'shadowColor',
      'shadowOpacity',
      'shadowRadius',
      'shadowOffset',
      'createShadow',
    ],
    owner: ['shadows', 'createShadow', 'smallElementShadow'],
    guard: 'lint:style-literals',
    catches:
      'an elevation or shadow written by hand instead of a shadows preset, which drifts between platforms',
    instead: 'a shadows.* preset',
  },
  {
    name: 'text-shadow',
    keys: ['textShadowOffset', 'textShadowRadius'],
    owner: ['mapTextShadow'],
    guard: 'eslint:textShadowRadiusSelector',
    instead: 'mapTextShadow',
  },
  {
    name: 'opacity',
    keys: ['opacity', 'activeOpacity'],
    owner: ['opacity'],
    guard: 'lint:style-literals',
    catches: 'an opacity written by hand instead of an opacity step',
    instead: 'an opacity.* step, or the shared press feedback',
  },
  {
    name: 'alpha',
    keys: ['colorWithOpacity'],
    owner: ['colorWithOpacity', 'opacity'],
    guard: 'lint:style-literals',
    catches:
      'a colour alpha written by hand, through colorWithOpacity or a hex suffix, instead of an opacity step',
    instead: 'colorWithOpacity(token, opacity.<step>)',
  },
  {
    name: 'status-tint',
    keys: [],
    owner: ['colors', 'darkColors'],
    guard: 'lint:style-literals',
    catches:
      'a notice ground or edge tinted from a status hue by hand, which disagrees with the banner of its tone',
    instead:
      'InlineNotice or NoticeBanner from src/shared/ui, or noticePalette, which reads the errorBg, warningBg and infoBg grounds',
  },
  {
    name: 'z-index',
    keys: ['zIndex'],
    owner: ['layers', 'floatingLayers'],
    guard: 'lint:style-literals',
    catches:
      'a layer written by hand, so two floating pieces can share a layer or cover each other',
    instead: 'a named layer from src/theme',
  },
  {
    name: 'motion',
    keys: ['duration', 'delay', 'withDelay'],
    owner: ['duration', 'easing', 'motionPairs', 'motionPresets', 'cameraMove'],
    guard: 'lint:style-literals',
    catches: 'an animation duration or delay written by hand instead of a named duration',
    instead: 'duration.<rung>, motionPresets.<pair> or cameraMove.<move> from src/theme',
  },
  {
    name: 'size',
    keys: [...SIZE_KEYS],
    owner: ['sizes', 'iconSize', 'controlHeight', 'layout', 'spacing'],
    guard: 'lint:style-literals',
    catches:
      'an icon tile, avatar, dot or handle sized by hand, so the same element draws at two sizes on two screens, or a new size no token or listed geometry accounts for',
    instead:
      'a sizes.*, iconSize.*, controlHeight.* or layout.* token from src/theme, a spacing.* step for an offset, or a listing with its reason in scripts/style-size-geometry.json for geometry only one component draws',
  },
  {
    name: 'container',
    keys: [],
    owner: [],
    guard: 'lint:style-literals',
    catches:
      'a card, button, chip, field, banner, sheet header or row drawn by hand outside src/shared/ui',
    instead:
      'Card, Button, ToggleButtonRow, TextField, NoticeBanner, SheetHeader or Row from src/shared/ui',
  },
  {
    name: 'badge',
    keys: [],
    owner: [],
    guard: 'lint:style-literals',
    catches: 'a new hand-built badge or pill with its own radius, padding and tint',
    instead: 'Badge from src/shared/ui, with the tone that names what it means',
  },
  {
    name: 'theme-import',
    keys: [],
    owner: [],
    guard: 'lint:style-literals',
    catches: 'a style value imported from inside src/theme rather than its one index',
    instead: "import from '@/theme', the one public surface",
  },
  {
    name: 'style-combo',
    keys: [],
    owner: [],
    guard: 'lint:style-literals',
    catches:
      'a text role and its colour, a row layout or a screen ground restated in a StyleSheet, so the same element draws differently on two screens',
    baseline: 'style-combo-baseline.json',
    instead:
      'Txt for a role and its ink, Stack for a row layout, ScreenSafeAreaView or ScreenScrollView for a screen ground, from src/shared/ui',
  },
];

/**
 * Keys that place or shape one element rather than draw the design language:
 * flex layout, position, proportion, text alignment and casing. A length that sizes or offsets an
 * element is the `size` class. They have no
 * scale to draw from, so no token owns them, and the completeness check lets
 * them pass. A key missing from here and from every class fails that check.
 */
export const STRUCTURAL_KEYS = [
  'alignContent',
  'alignItems',
  'alignSelf',
  'aspectRatio',
  'backfaceVisibility',
  'borderStyle',
  'direction',
  'display',
  'flex',
  'flexBasis',
  'flexDirection',
  'flexGrow',
  'flexShrink',
  'flexWrap',
  'includeFontPadding',
  'justifyContent',
  'overflow',
  'pointerEvents',
  'position',
  'resizeMode',
  'textAlign',
  'textAlignVertical',
  'textDecorationLine',
  'textTransform',
  'transform',
  'transformOrigin',
  'writingDirection',
];

/** Where the classes are judged: the app source, less the owner and the tests. */
export function judged(rel) {
  return (
    rel.startsWith('src/') &&
    /\.tsx?$/.test(rel) &&
    !rel.startsWith('src/theme/') &&
    !/(^|\/)(__tests__|__mocks__)\//.test(rel) &&
    !/\.test\.tsx?$/.test(rel)
  );
}

/**
 * The files that own a badge or a pill: `Badge.tsx` draws every count, record,
 * change and status, and `FloatingPill.tsx` draws the floating pill.
 */
const BADGE_OWNERS = new Set(['src/shared/ui/Badge.tsx', 'src/shared/ui/FloatingPill.tsx']);

/**
 * The file that draws a triangle from border widths. There the widths are the
 * shape's own half-extents and no line is stroked, so no stroke token applies.
 */
/**
 * The files that run outside the React Native runtime, so they read the pure
 * theme modules directly and not the index, which pulls in the native component
 * library: the widget palette, which a codegen script derives, and the map
 * icons, which the Connect web page bundles.
 */
const THEME_MODULE_OWNERS = new Set([
  'src/shared/theme/widgetTheme.ts',
  'src/features/maps/lib/mapIcons.ts',
]);

const BORDER_SHAPE_OWNERS = new Set(['src/shared/ui/CompassArrow.tsx']);

/**
 * Whether `className` judges `rel`. The containers are built in
 * `src/shared/ui`, so a card or a button drawn there is the owner, not a copy.
 * A badge or a pill drawn anywhere outside its owners is a copy.
 */
export function judgedFor(className, rel) {
  if (className === 'container' && rel.startsWith('src/shared/ui/')) return false;
  if (className === 'badge' && BADGE_OWNERS.has(rel)) return false;
  if (className === 'theme-import' && THEME_MODULE_OWNERS.has(rel)) return false;
  if (className === 'border-width' && BORDER_SHAPE_OWNERS.has(rel)) return false;
  return judged(rel);
}

export function parse(rel, text) {
  return ts.createSourceFile(
    rel,
    text,
    ts.ScriptTarget.Latest,
    true,
    rel.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS
  );
}

function keyName(name) {
  if (!name) return null;
  if (ts.isIdentifier(name) || ts.isStringLiteralLike(name)) return name.text;
  return null;
}

const unwrap = (expr) => {
  let at = expr;
  while (
    at &&
    (ts.isParenthesizedExpression(at) ||
      ts.isAsExpression(at) ||
      ts.isSatisfiesExpression(at) ||
      ts.isNonNullExpression(at))
  ) {
    at = at.expression;
  }
  return at;
};

/** A colour read naming a status hue: `colors.warning`, `palette.errorDeep`. */
const STATUS_HUE = /(^|\.)(warning|error|info)[A-Za-z]*$/;

/**
 * Each status hue in `expr` given an alpha by hand: `colorWithOpacity` on one,
 * a two-digit hex appended with `+`, or the same in a template. Both branches
 * of a conditional count, and the fallback of `??` and `||`.
 */
function statusTints(expr, sf) {
  const value = unwrap(expr);
  if (!value) return [];
  if (ts.isConditionalExpression(value)) {
    return [...statusTints(value.whenTrue, sf), ...statusTints(value.whenFalse, sf)];
  }
  if (ts.isBinaryExpression(value)) {
    const op = value.operatorToken.kind;
    if (op === ts.SyntaxKind.QuestionQuestionToken || op === ts.SyntaxKind.BarBarToken) {
      return [...statusTints(value.left, sf), ...statusTints(value.right, sf)];
    }
    const right = unwrap(value.right);
    if (
      op === ts.SyntaxKind.PlusToken &&
      STATUS_HUE.test(unwrap(value.left).getText(sf)) &&
      ts.isStringLiteralLike(right) &&
      /^[0-9A-Fa-f]{2}$/.test(right.text)
    ) {
      return [`${unwrap(value.left).getText(sf)} + '${right.text}'`];
    }
    return [];
  }
  if (
    ts.isCallExpression(value) &&
    calleeName(value) === 'colorWithOpacity' &&
    value.arguments[0] &&
    STATUS_HUE.test(unwrap(value.arguments[0]).getText(sf))
  ) {
    return [`colorWithOpacity(${unwrap(value.arguments[0]).getText(sf)}, …)`];
  }
  if (
    ts.isTemplateExpression(value) &&
    value.head.text === '' &&
    value.templateSpans.length === 1 &&
    STATUS_HUE.test(value.templateSpans[0].expression.getText(sf)) &&
    /^[0-9A-Fa-f]{2}$/.test(value.templateSpans[0].literal.text)
  ) {
    const span = value.templateSpans[0];
    return [`\`\${${span.expression.getText(sf)}}${span.literal.text}\``];
  }
  return [];
}

/**
 * The literals a value is written as: the value itself, either branch of a
 * conditional, or the fallback of `??` and `||`. A zero is not counted, since
 * it removes the property's effect rather than choosing a step, and neither is
 * an opacity of one.
 */
function literals(expr, { skipOne = false, objects = false } = {}) {
  const value = unwrap(expr);
  if (!value) return [];
  if (ts.isConditionalExpression(value)) {
    return [
      ...literals(value.whenTrue, { skipOne, objects }),
      ...literals(value.whenFalse, { skipOne, objects }),
    ];
  }
  if (
    ts.isBinaryExpression(value) &&
    (value.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken ||
      value.operatorToken.kind === ts.SyntaxKind.BarBarToken)
  ) {
    return literals(value.right, { skipOne, objects });
  }
  if (
    ts.isPrefixUnaryExpression(value) &&
    value.operator === ts.SyntaxKind.MinusToken &&
    ts.isNumericLiteral(value.operand)
  ) {
    return [`-${value.operand.text}`];
  }
  if (ts.isNumericLiteral(value)) {
    const n = Number(value.text);
    if (n === 0 || (skipOne && n === 1)) return [];
    return [value.text];
  }
  if (ts.isStringLiteralLike(value)) return [value.text];
  if (objects && ts.isObjectLiteralExpression(value)) {
    const numbers = value.properties.flatMap((p) =>
      ts.isPropertyAssignment(p) ? literals(p.initializer) : []
    );
    return numbers.length > 0 ? [value.getText()] : [];
  }
  return [];
}

/**
 * The parts of a border width that are not a stroke read, as source text. A
 * width is drawn from the four in `stroke` or switched off with 0, so a number,
 * the platform hairline read directly, a local constant and any arithmetic on
 * them are all a fifth width nobody chose. Either branch of a conditional and
 * both sides of `??` and `||` are judged.
 */
function nonStrokeWidths(expr, sf) {
  const value = unwrap(expr);
  if (!value) return [];
  if (ts.isConditionalExpression(value)) {
    return [...nonStrokeWidths(value.whenTrue, sf), ...nonStrokeWidths(value.whenFalse, sf)];
  }
  if (
    ts.isBinaryExpression(value) &&
    (value.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken ||
      value.operatorToken.kind === ts.SyntaxKind.BarBarToken)
  ) {
    return [...nonStrokeWidths(value.left, sf), ...nonStrokeWidths(value.right, sf)];
  }
  if (ts.isNumericLiteral(value) && Number(value.text) === 0) return [];
  if (ts.isIdentifier(value) && value.text === 'undefined') return [];
  if (
    ts.isPropertyAccessExpression(value) &&
    ts.isIdentifier(value.expression) &&
    value.expression.text === 'stroke'
  ) {
    return [];
  }
  // A width handed on from another object's own border width was judged where
  // that object set it, as a control's skin is.
  if (ts.isPropertyAccessExpression(value) && BORDER_WIDTH_KEYS.has(value.name.text)) return [];
  return [value.getText(sf)];
}

/** A JSX attribute's value expression, a quoted attribute included. */
function attributeValue(attr) {
  const init = attr.initializer;
  if (!init) return undefined;
  if (ts.isStringLiteral(init)) return init;
  if (ts.isJsxExpression(init)) return init.expression;
  return undefined;
}

function calleeName(call) {
  const callee = unwrap(call.expression);
  if (ts.isIdentifier(callee)) return callee.text;
  if (ts.isPropertyAccessExpression(callee)) return callee.name.text;
  return null;
}

const ANIMATION_CONFIG_CALLS = new Set([
  'withTiming',
  'withSpring',
  'withDecay',
  'timing',
  'spring',
  'decay',
  'configureNext',
  'motionTiming',
]);

/** Camera moves, by the argument count at which the last one is the duration. */
const CAMERA_CALLS = new Map([
  ['setCamera', 2],
  ['fitBounds', 3],
]);

/** Whether an object is handed straight to a timing call, which counts it already. */
function isAnimationConfigArgument(object) {
  let child = object;
  let parent = object.parent;
  while (
    parent &&
    (ts.isParenthesizedExpression(parent) ||
      ts.isAsExpression(parent) ||
      ts.isSatisfiesExpression(parent))
  ) {
    child = parent;
    parent = parent.parent;
  }
  return (
    !!parent &&
    ts.isCallExpression(parent) &&
    parent.arguments.includes(child) &&
    ANIMATION_CONFIG_CALLS.has(calleeName(parent))
  );
}

/** The style objects a container name is matched against, by kind. */
const CONTAINER_KINDS = [
  ['card', /card/i, 'surface'],
  ['button', /(button|btn)/i, 'surface'],
  ['chip', /(chip|pill)/i, 'surface'],
  ['field', /(input|field)/i, 'surface'],
  ['banner', /(banner|notice)/i, 'fill'],
  ['sheet header', /sheetHeader/i, 'any'],
  ['row', /row$/i, 'divider'],
];

/**
 * Whether a `StyleSheet.create` entry draws a badge or a pill by hand: named as
 * a badge, a tag or a pill, and giving itself a radius. Its fill may come from
 * a style beside it or from the element, so the radius is what marks the shape.
 * The text inside one is named for its text and sets no radius.
 */
function isHandBuiltBadge(name, style) {
  if (!/(badge|tag|pill)/i.test(name)) return false;
  return style.properties.some((p) => keyName(p.name) === 'borderRadius');
}

const DIVIDER_KEYS = new Set(['borderBottomWidth', 'borderTopWidth']);
const PADDING_KEYS = new Set(['padding', 'paddingHorizontal', 'paddingVertical']);

/**
 * The kind of container a `StyleSheet.create` entry draws by hand, or null.
 * A card, button, chip or field is a filled or bordered shape with a radius;
 * a banner is a filled strip; a row is one with a divider rule. The name says
 * which, the keys say it draws a surface rather than lays out. Whatever the name, a style that is
 * filled, rounded and padded is a surface holding content, a card drawn beside the shared one.
 */
function containerKind(name, style) {
  const keys = new Set(style.properties.map((p) => keyName(p.name)).filter(Boolean));
  const filled = keys.has('backgroundColor');
  const bordered = keys.has('borderWidth');
  const rounded = keys.has('borderRadius');
  for (const [kind, pattern, needs] of CONTAINER_KINDS) {
    if (!pattern.test(name)) continue;
    if (needs === 'any') return kind;
    if (needs === 'surface' && (filled || bordered) && rounded) return kind;
    if (needs === 'fill' && filled) return kind;
    if (needs === 'divider' && [...keys].some((k) => DIVIDER_KEYS.has(k))) return kind;
  }
  const padded = [...keys].some((k) => PADDING_KEYS.has(k));
  if (filled && rounded && padded && !/(badge|tag|pill)/i.test(name)) return 'surface';
  return null;
}

const NUMBER = /^-?[0-9.]+$/;

/**
 * Whether a literal is a value of the class: a weight may be written either
 * way, a family is a name, and every other class is a number, so a string
 * under a shared key such as an `opacity` label is not one.
 */
function accepts(className, value, objects) {
  if (className === 'font-weight') return true;
  if (className === 'font-family') return !NUMBER.test(value);
  return objects || NUMBER.test(value);
}

/** Whether a node sits in a `StyleSheet.create` or a `style` or `*Style` prop. */
function inStyle(node, sf) {
  for (let at = node.parent; at; at = at.parent) {
    if (ts.isJsxAttribute(at)) return /^(style|\w+Style)$/.test(keyName(at.name) ?? '');
    if (ts.isCallExpression(at) && /StyleSheet\.create$/.test(at.expression.getText(sf))) {
      return true;
    }
  }
  return false;
}

/** Whether an import specifier in `rel` names a module inside `src/theme` past its index. */
function deepThemeImport(rel, specifier) {
  const target = specifier.startsWith('@/')
    ? `src/${specifier.slice(2)}`
    : specifier.startsWith('.')
      ? posix.join(posix.dirname(rel), specifier)
      : null;
  return target !== null && target.startsWith('src/theme/') && target !== 'src/theme/index';
}

/** A constant named for a gap, radius, padding or margin, in upper case. */
const LAYOUT_CONSTANT_NAME = /^[A-Z][A-Z0-9_]*(RADIUS|GAP|PADDING|MARGIN)$/;

/** Whether an expression is a bare number, a negative one included. */
function isBareNumber(expr) {
  const value = unwrap(expr);
  if (!value) return false;
  if (ts.isNumericLiteral(value)) return true;
  return (
    ts.isPrefixUnaryExpression(value) &&
    value.operator === ts.SyntaxKind.MinusToken &&
    ts.isNumericLiteral(value.operand)
  );
}

const ROW_LAYOUT_KEYS = new Set(['flexDirection', 'alignItems', 'gap', 'justifyContent']);

/**
 * The shape a flat `StyleSheet` entry restates, as the primitive that draws it
 * instead, or null. An entry restates a shape only when that shape is all it
 * sets: one `typography.*` spread and a `color` (a role and its ink), a row's
 * `flexDirection: 'row'` and `alignItems` with at most `gap` and
 * `justifyContent`, or a screen's `flex: 1` on `colors.surfacePage`. Any other
 * property makes it a style of its own, and it is not counted.
 */
function restatedShape(style, sf) {
  const spreads = [];
  const values = new Map();
  for (const p of style.properties) {
    if (ts.isSpreadAssignment(p)) {
      spreads.push(unwrap(p.expression));
      continue;
    }
    const key = ts.isPropertyAssignment(p) ? keyName(p.name) : null;
    if (!key) return null;
    values.set(key, unwrap(p.initializer));
  }
  const keys = [...values.keys()];
  const isTypographySpread = (expr) =>
    !!expr &&
    ts.isPropertyAccessExpression(expr) &&
    ts.isIdentifier(expr.expression) &&
    expr.expression.text === 'typography';

  if (
    spreads.length === 1 &&
    isTypographySpread(spreads[0]) &&
    keys.length === 1 &&
    keys[0] === 'color'
  ) {
    return 'a text role and ink, use Txt';
  }
  if (spreads.length === 0 && keys.includes('flexDirection') && keys.includes('alignItems')) {
    const direction = values.get('flexDirection');
    const onlyRowKeys = keys.every((key) => ROW_LAYOUT_KEYS.has(key));
    if (onlyRowKeys && ts.isStringLiteralLike(direction) && direction.text === 'row') {
      return 'a row layout, use Stack';
    }
  }
  if (
    spreads.length === 0 &&
    keys.length === 2 &&
    keys.includes('flex') &&
    keys.includes('backgroundColor') &&
    ts.isNumericLiteral(values.get('flex')) &&
    values.get('flex').text === '1' &&
    values.get('backgroundColor').getText(sf) === 'colors.surfacePage'
  ) {
    return 'a screen ground, use ScreenSafeAreaView or ScreenScrollView';
  }
  return null;
}

/**
 * Every site in one file where `className` takes a value written by hand, as
 * `{ line, text }`. The sites are what the guard counts.
 */
export function literalSites(sf, className) {
  const sites = [];
  const at = (node, text) =>
    sites.push({ line: sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1, text });
  const cls = STYLE_CLASSES.find((c) => c.name === className);
  if (!cls) throw new Error(`no style class named ${className}`);
  const keys = new Set(cls.keys);
  const skipOne = className === 'opacity' || className === 'alpha';

  const visit = (node) => {
    switch (className) {
      case 'icon-size':
        if (ts.isJsxAttribute(node) && keyName(node.name) === 'size') {
          for (const v of literals(attributeValue(node))) {
            if (/^-?[0-9.]+$/.test(v)) at(node, `size={${v}}`);
          }
        }
        break;
      case 'motion':
        // An object naming an easing is an animation config wherever it is
        // built, so its duration counts even outside a timing call.
        if (
          ts.isObjectLiteralExpression(node) &&
          !isAnimationConfigArgument(node) &&
          node.properties.some(
            (p) =>
              (ts.isPropertyAssignment(p) || ts.isShorthandPropertyAssignment(p)) &&
              keyName(p.name) === 'easing'
          )
        ) {
          for (const p of node.properties) {
            const key = ts.isPropertyAssignment(p) ? keyName(p.name) : null;
            if (key !== 'duration' && key !== 'delay') continue;
            for (const v of literals(p.initializer)) at(p, `${key}: ${v}`);
          }
        }
        if (ts.isCallExpression(node)) {
          const name = calleeName(node);
          if (name && ANIMATION_CONFIG_CALLS.has(name)) {
            for (const arg of node.arguments) {
              const obj = unwrap(arg);
              if (!obj || !ts.isObjectLiteralExpression(obj)) continue;
              for (const p of obj.properties) {
                const key = ts.isPropertyAssignment(p) ? keyName(p.name) : null;
                if (key !== 'duration' && key !== 'delay') continue;
                for (const v of literals(p.initializer)) at(p, `${key}: ${v}`);
              }
            }
          }
          const cameraArity = name ? CAMERA_CALLS.get(name) : undefined;
          if (cameraArity && node.arguments.length === cameraArity) {
            for (const v of literals(node.arguments[cameraArity - 1])) {
              if (/^[0-9.]+$/.test(v)) at(node, `${name}(…, ${v})`);
            }
          }
          const callee = unwrap(node.expression);
          const memberTiming =
            ts.isPropertyAccessExpression(callee) &&
            (callee.name.text === 'duration' || callee.name.text === 'delay');
          const firstArgTiming =
            name === 'withDelay' ||
            (ts.isPropertyAccessExpression(callee) &&
              callee.name.text === 'create' &&
              callee.expression.getText(sf) === 'LayoutAnimation');
          if ((memberTiming || firstArgTiming) && node.arguments[0]) {
            for (const v of literals(node.arguments[0])) {
              if (/^[0-9.]+$/.test(v)) at(node, `${name}(${v})`);
            }
          }
        }
        break;
      case 'alpha':
        if (ts.isCallExpression(node) && calleeName(node) === 'colorWithOpacity') {
          for (const v of literals(node.arguments[1], { skipOne })) {
            at(node, `colorWithOpacity(…, ${v})`);
          }
        }
        // A two-digit hex alpha appended to an interpolated colour: `${c}33`.
        if (ts.isTemplateExpression(node)) {
          const tail = node.templateSpans[node.templateSpans.length - 1]?.literal.text ?? '';
          if (/^[0-9A-Fa-f]{2}$/.test(tail)) at(node, `\`\${…}${tail}\``);
        }
        // The same alpha concatenated onto a colour: `c + '33'`. On an rgba
        // token it yields an invalid colour and nothing says so.
        if (
          ts.isBinaryExpression(node) &&
          node.operatorToken.kind === ts.SyntaxKind.PlusToken &&
          ts.isStringLiteralLike(node.right) &&
          /^[0-9A-Fa-f]{2}$/.test(node.right.text) &&
          !ts.isStringLiteralLike(node.left)
        ) {
          at(node, `… + '${node.right.text}'`);
        }
        break;
      case 'status-tint': {
        // A ground or an edge tinted from a status hue by hand, in a style or
        // in a constant a style reads.
        const key = ts.isPropertyAssignment(node) ? keyName(node.name) : null;
        const value =
          key === 'backgroundColor' || key === 'borderColor'
            ? node.initializer
            : ts.isVariableDeclaration(node)
              ? node.initializer
              : null;
        for (const text of statusTints(value, sf)) at(node, text);
        break;
      }
      case 'shadow':
        if (ts.isCallExpression(node) && calleeName(node) === 'createShadow') {
          for (const v of literals(node.arguments[0])) at(node, `createShadow(${v})`);
        }
        break;
      case 'container':
        if (
          ts.isCallExpression(node) &&
          /StyleSheet\.create$/.test(node.expression.getText(sf)) &&
          node.arguments[0] &&
          ts.isObjectLiteralExpression(unwrap(node.arguments[0]))
        ) {
          for (const p of unwrap(node.arguments[0]).properties) {
            const name = keyName(p.name);
            const style = ts.isPropertyAssignment(p) ? unwrap(p.initializer) : null;
            if (!name || !style || !ts.isObjectLiteralExpression(style)) continue;
            const kind = containerKind(name, style);
            if (kind) at(p, `${name}: a hand-built ${kind}`);
          }
        }
        break;
      case 'badge':
        if (
          ts.isCallExpression(node) &&
          /StyleSheet\.create$/.test(node.expression.getText(sf)) &&
          node.arguments[0] &&
          ts.isObjectLiteralExpression(unwrap(node.arguments[0]))
        ) {
          for (const p of unwrap(node.arguments[0]).properties) {
            const name = keyName(p.name);
            const style = ts.isPropertyAssignment(p) ? unwrap(p.initializer) : null;
            if (!name || !style || !ts.isObjectLiteralExpression(style)) continue;
            if (isHandBuiltBadge(name, style)) at(p, `${name}: a hand-built badge`);
          }
        }
        break;
      case 'layout-constant':
        if (
          ts.isVariableDeclaration(node) &&
          ts.isIdentifier(node.name) &&
          LAYOUT_CONSTANT_NAME.test(node.name.text) &&
          isBareNumber(node.initializer)
        ) {
          at(node, `${node.name.text} = ${unwrap(node.initializer).getText(sf)}`);
        }
        break;
      case 'style-combo':
        if (
          ts.isCallExpression(node) &&
          /StyleSheet\.create$/.test(node.expression.getText(sf)) &&
          node.arguments[0] &&
          ts.isObjectLiteralExpression(unwrap(node.arguments[0]))
        ) {
          for (const p of unwrap(node.arguments[0]).properties) {
            const name = keyName(p.name);
            const style = ts.isPropertyAssignment(p) ? unwrap(p.initializer) : null;
            if (!name || !style || !ts.isObjectLiteralExpression(style)) continue;
            const shape = restatedShape(style, sf);
            if (shape) at(p, `${name}: ${shape}`);
          }
        }
        break;
      case 'theme-import':
        if (
          (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) &&
          node.moduleSpecifier &&
          ts.isStringLiteral(node.moduleSpecifier) &&
          deepThemeImport(sf.fileName, node.moduleSpecifier.text)
        ) {
          at(node, `from '${node.moduleSpecifier.text}'`);
        }
        break;
      default:
        break;
    }

    if (keys.size > 0 && className !== 'icon-size') {
      if (className === 'border-width') {
        const key =
          ts.isPropertyAssignment(node) || ts.isJsxAttribute(node) ? keyName(node.name) : null;
        if (key && keys.has(key)) {
          const value = ts.isJsxAttribute(node) ? attributeValue(node) : node.initializer;
          for (const v of nonStrokeWidths(value, sf)) at(node, `${key}: ${v}`);
        }
      } else if (ts.isPropertyAssignment(node) && keys.has(keyName(node.name))) {
        const key = keyName(node.name);
        // A shadow's offset and colour are read whole, so either is counted
        // whatever its value: a named or rgba colour is not a number.
        const objects = key === 'shadowOffset' || key === 'shadowColor';
        // `elevation` is also the climb of a ride, in data objects everywhere;
        // only a style's elevation is a shadow.
        // A length is a size only in a style: the same keys name a hit slop, a chart's padding
        // and a data object's bounds. A zero and a one point hairline choose no size.
        const counted =
          className !== 'motion' &&
          (key !== 'elevation' || inStyle(node, sf)) &&
          (className !== 'size' || inStyle(node, sf));
        const skip = className === 'size' ? { skipOne: true } : { skipOne, objects };
        if (counted) {
          for (const v of literals(node.initializer, skip)) {
            if (className === 'size' && v === '-1') continue;
            if (accepts(className, v, objects)) at(node, `${key}: ${v}`);
          }
        }
      }
      if (
        ts.isJsxAttribute(node) &&
        keys.has(keyName(node.name)) &&
        className !== 'motion' &&
        className !== 'size' &&
        className !== 'border-width' &&
        className !== 'colour'
      ) {
        for (const v of literals(attributeValue(node), { skipOne })) {
          if (accepts(className, v, false)) at(node, `${keyName(node.name)}={${v}}`);
        }
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return sites;
}

/**
 * The weights a static font file has no face for, by the number or the name
 * React Native takes for it. A 500 resolves to 400 or 600 depending on the
 * platform, so the same text draws two weights, and the scale draws nothing
 * above 700.
 */
const OFF_SCALE_WEIGHTS = new Map([
  ['500', '500'],
  ['medium', '500'],
  ['800', '800'],
  ['heavy', '800'],
  ['900', '900'],
  ['black', '900'],
]);

/** Every font weight off the scale's 400, 600 and 700, anywhere under `src/` including the theme. */
export function offScaleWeightSites(sf) {
  const sites = [];
  const visit = (node) => {
    const key =
      ts.isPropertyAssignment(node) || ts.isJsxAttribute(node) ? keyName(node.name) : null;
    if (key === 'fontWeight') {
      const value = ts.isJsxAttribute(node) ? attributeValue(node) : node.initializer;
      for (const v of literals(value)) {
        const weight = OFF_SCALE_WEIGHTS.get(String(v));
        if (weight) {
          sites.push({
            line: sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1,
            text: `fontWeight: ${weight}`,
          });
        }
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return sites;
}

function styleObjectKeys(expr, out) {
  const value = unwrap(expr);
  if (!value) return;
  if (ts.isObjectLiteralExpression(value)) {
    for (const p of value.properties) {
      if (ts.isPropertyAssignment(p) || ts.isShorthandPropertyAssignment(p)) {
        const key = keyName(p.name);
        if (key) out.push({ key, node: p });
      }
    }
  } else if (ts.isArrayLiteralExpression(value)) {
    for (const e of value.elements) styleObjectKeys(e, out);
  } else if (ts.isConditionalExpression(value)) {
    styleObjectKeys(value.whenTrue, out);
    styleObjectKeys(value.whenFalse, out);
  } else if (ts.isBinaryExpression(value)) {
    styleObjectKeys(value.left, out);
    styleObjectKeys(value.right, out);
  }
}

/**
 * Every style key one file sets, as `{ key, line }`: the keys of each entry in
 * a `StyleSheet.create` and of each object written into a `style` prop or a
 * `*Style` prop.
 */
export function styleKeys(sf) {
  const found = [];
  const visit = (node) => {
    if (
      ts.isCallExpression(node) &&
      /StyleSheet\.create$/.test(node.expression.getText(sf)) &&
      node.arguments[0]
    ) {
      const sheet = unwrap(node.arguments[0]);
      if (ts.isObjectLiteralExpression(sheet)) {
        for (const p of sheet.properties) {
          if (ts.isPropertyAssignment(p)) styleObjectKeys(p.initializer, found);
        }
      }
    }
    if (
      ts.isJsxAttribute(node) &&
      /^(style|\w+Style)$/.test(keyName(node.name) ?? '') &&
      node.initializer &&
      ts.isJsxExpression(node.initializer)
    ) {
      styleObjectKeys(node.initializer.expression, found);
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return found.map(({ key, node }) => ({
    key,
    line: sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1,
  }));
}
