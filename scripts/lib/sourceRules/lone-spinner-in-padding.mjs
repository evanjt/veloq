import { TESTS, jsxAttribute, parseSource, propertyName, ts } from './shared.mjs';

// A box these keys alone lay out has no size of its own: its height is the
// padding around whatever sits inside it.
const PADDING_ONLY_KEYS = new Set([
  'padding',
  'paddingVertical',
  'paddingHorizontal',
  'paddingTop',
  'paddingBottom',
  'paddingStart',
  'paddingEnd',
  'paddingLeft',
  'paddingRight',
  'alignItems',
  'justifyContent',
]);

const SPINNER_TAGS = new Set(['ActivityIndicator', 'Spinner']);

/** The names of every `StyleSheet.create` entry laid out by padding and alignment alone. */
function paddingOnlyStyles(sf) {
  const names = new Set();
  const visit = (node) => {
    if (
      ts.isCallExpression(node) &&
      node.expression.getText(sf) === 'StyleSheet.create' &&
      node.arguments[0] &&
      ts.isObjectLiteralExpression(node.arguments[0])
    ) {
      for (const entry of node.arguments[0].properties) {
        const name = propertyName(entry);
        if (!name || !ts.isPropertyAssignment(entry)) continue;
        if (!ts.isObjectLiteralExpression(entry.initializer)) continue;
        const keys = entry.initializer.properties.map(propertyName);
        if (keys.length > 0 && keys.every((key) => key !== null && PADDING_ONLY_KEYS.has(key)))
          names.add(name);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return names;
}

/** Whether a `style` expression is made only of padding-only `styles.<name>` references. */
function stylesPaddingOnly(expression, paddingOnly) {
  const isRef = (node) => ts.isPropertyAccessExpression(node) && paddingOnly.has(node.name.text);
  if (isRef(expression)) return true;
  return (
    ts.isArrayLiteralExpression(expression) &&
    expression.elements.length > 0 &&
    expression.elements.every(isRef)
  );
}

/** Every element whose only child is a spinner and whose style is padding-only. */
function loneSpinnerSites(file, text) {
  const sf = parseSource(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const paddingOnly = paddingOnlyStyles(sf);
  if (paddingOnly.size === 0) return [];
  const sites = [];
  const visit = (node) => {
    if (ts.isJsxElement(node)) {
      const style = jsxAttribute(node.openingElement, 'style')?.initializer?.expression;
      const children = node.children.filter(
        (child) => !(ts.isJsxText(child) && child.containsOnlyTriviaWhiteSpaces)
      );
      const only = children.length === 1 ? children[0] : null;
      const tag =
        only && (ts.isJsxSelfClosingElement(only) || ts.isJsxElement(only))
          ? (ts.isJsxElement(only) ? only.openingElement : only).tagName.getText(sf)
          : null;
      if (style && tag && SPINNER_TAGS.has(tag) && stylesPaddingOnly(style, paddingOnly)) {
        const { line } = sf.getLineAndCharacterOfPosition(node.getStart(sf));
        sites.push(`${file}:${line + 1}  <${tag}> alone in a box sized by its padding`);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return sites;
}

// A first load of content whose shape is known draws a placeholder in that
// shape. A spinner alone in a box sized by its padding is replaced by
// content of another height, so everything below it moves on arrival.
export default {
  catches:
    'a spinner alone in a box sized by its padding, which the content it waits for replaces at another height and so moves everything below it',
  pathspec: ['src'],
  check(sources) {
    const out = [];
    for (const [file, text] of sources) {
      if (!file.endsWith('.tsx') || TESTS.test(file)) continue;
      out.push(...loneSpinnerSites(file, text));
    }
    return out;
  },
  fix: 'draw a skeleton the size of what replaces it, or give the wait a box of that size',
};
