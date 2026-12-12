import { TESTS, objectLiteral, parseSource, propertyName, ts } from './shared.mjs';

const COLOUR_PROPERTY = /^(?:color|backgroundColor|border\w*Color)$/;

/**
 * Every `<colour property>: colors.<token>` in a file, for a token in `tokens`,
 * that nothing pairs with the dark value. A site is paired when the
 * file reads `darkColors.<token>`, or when it sits in a style `K` and the same
 * object holds a `KDark` that sets the same property, which is how a dark
 * theme swaps one role for another.
 */
function lightOnlySites(text, tokens) {
  const sf = parseSource('x.tsx', text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const sites = [];
  const visit = (node) => {
    if (
      ts.isPropertyAssignment(node) &&
      COLOUR_PROPERTY.test(propertyName(node) ?? '') &&
      ts.isPropertyAccessExpression(node.initializer) &&
      ts.isIdentifier(node.initializer.expression) &&
      node.initializer.expression.text === 'colors' &&
      tokens.includes(node.initializer.name.text)
    ) {
      const token = node.initializer.name.text;
      if (!new RegExp(`darkColors\\.${token}\\b`).test(text) && !hasDarkSibling(node)) {
        sites.push({ token, line: sf.getLineAndCharacterOfPosition(node.getStart()).line + 1 });
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return sites;
}

/** Whether the style holding `property` has a `<name>Dark` sibling setting it too. */
function hasDarkSibling(property) {
  const style = property.parent;
  const entry = style?.parent;
  if (!ts.isObjectLiteralExpression(style) || !entry || !ts.isPropertyAssignment(entry)) {
    return false;
  }
  const name = propertyName(entry);
  const sheet = entry.parent;
  if (!name || !ts.isObjectLiteralExpression(sheet)) return false;
  const dark = sheet.properties.find(
    (p) => ts.isPropertyAssignment(p) && propertyName(p) === `${name}Dark`
  );
  return (
    !!dark &&
    ts.isObjectLiteralExpression(dark.initializer) &&
    dark.initializer.properties.some((p) => propertyName(p) === propertyName(property))
  );
}

/**
 * Tokens whose light value is read through the static `colors` object and whose
 * dark value differs, so a style that names only the light one is wrong in the
 * dark theme, whether it colours text, fills a view or outlines one.
 */
const DARK_COUNTERPART_TOKENS = [
  'actionLink',
  'textSecondary',
  'errorText',
  'warningText',
  'surfacePage',
  'border',
];

// `colors` holds the light value and `darkColors` the dark one. A token the
// dark theme redefines, read as `colors.<token>` in a file that switches on
// `isDark`, draws the light value in both themes unless the file reads
// `darkColors.<token>` or the style has a `<name>Dark` sibling setting the same
// property. The family check measures each theme on its own value, so that mix
// is never measured.
export default {
  catches: 'a light-only text, ground or border colour drawn in dark mode',
  pathspec: ['src'],
  check(sources) {
    const families = objectLiteral(
      sources.get('src/theme/tokenFamilies.ts') ?? '',
      'TOKEN_FAMILIES'
    );
    const light = objectLiteral(sources.get('src/theme/colors.ts') ?? '', 'colors');
    const dark = objectLiteral(sources.get('src/theme/colors.ts') ?? '', 'darkColors');
    if (!families || !light || !dark) {
      return [
        'src/theme/tokenFamilies.ts and src/theme/colors.ts  need TOKEN_FAMILIES, colors and darkColors for this rule to read',
      ];
    }
    // The keys that read a role are spread in from the generated token table,
    // so their values are read there.
    const generated = sources.get('src/theme/colourTokens.generated.ts');
    const roles = generated === undefined ? null : objectLiteral(generated, 'roleColours');
    if (/\.\.\.roleColours\./.test(sources.get('src/theme/colors.ts') ?? '') && !roles) {
      return [
        'src/theme/colourTokens.generated.ts  needs roleColours, which colors.ts spreads, for this rule to read',
      ];
    }
    const roleTheme = (theme) => {
      const property = roles?.properties.find(
        (p) => ts.isPropertyAssignment(p) && propertyName(p) === theme
      );
      return property && ts.isObjectLiteralExpression(property.initializer)
        ? property.initializer.properties
        : [];
    };
    const initialisers = (literal, theme) =>
      new Map(
        [...roleTheme(theme), ...literal.properties]
          .filter((p) => ts.isPropertyAssignment(p))
          .map((p) => [propertyName(p), p.initializer.getText()])
      );
    const lightValues = initialisers(light, 'light');
    const darkValues = initialisers(dark, 'dark');
    const classified = new Set(
      families.properties.filter((p) => ts.isPropertyAssignment(p)).map(propertyName)
    );
    const tokens = DARK_COUNTERPART_TOKENS.filter(
      (token) =>
        classified.has(token) &&
        darkValues.has(token) &&
        darkValues.get(token) !== lightValues.get(token)
    );

    const out = [];
    for (const [file, text] of sources) {
      if (!/\.tsx?$/.test(file) || TESTS.test(file) || file.startsWith('src/theme/')) continue;
      if (!/\bisDark\b/.test(text)) continue;
      for (const site of lightOnlySites(text, tokens)) {
        out.push(`${file}:${site.line}  draws colors.${site.token} with no dark counterpart`);
      }
    }
    return out;
  },
  fix: 'build the style from the theme palette, `themedStyles(make, isDark)`, or read `isDark ? darkColors.<token> : colors.<token>`',
};
