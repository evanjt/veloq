import { TESTS, jsxAttribute, parseSource, propertyName, ts } from './shared.mjs';

// Files whose WebViews never reach the screen, with the invert opt-out rule
// below giving the reason.
const INVERT_EXEMPT = ['src/features/maps/components/TerrainSnapshotWebView.tsx'];

const INVERT_OPT_OUT = 'accessibilityIgnoresInvertColors';

/** Whether an `Image`'s `source` is an object literal carrying a `uri`. */
function sourcesUri(element) {
  const source = jsxAttribute(element, 'source');
  const expression = source?.initializer?.expression;
  return (
    expression !== undefined &&
    ts.isObjectLiteralExpression(expression) &&
    expression.properties.some((property) => propertyName(property) === 'uri')
  );
}

/**
 * Every `<WebView>`, and every `<Image>` whose source is a URI, that neither
 * carries the invert opt-out nor sits inside an element that does.
 */
function invertUnprotectedSites(file, text) {
  const sf = parseSource('x.tsx', text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const sites = [];
  const protectedBy = (node) => {
    for (let at = node; at; at = at.parent) {
      const element = ts.isJsxElement(at) ? at.openingElement : at;
      if (
        (ts.isJsxOpeningElement(element) || ts.isJsxSelfClosingElement(element)) &&
        jsxAttribute(element, INVERT_OPT_OUT)
      )
        return true;
    }
    return false;
  };
  const visit = (node) => {
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
      const tag = node.tagName.getText(sf);
      const shown = tag === 'WebView' || (tag === 'Image' && sourcesUri(node));
      if (shown && !protectedBy(node)) {
        const { line } = sf.getLineAndCharacterOfPosition(node.getStart(sf));
        sites.push(`${file}:${line + 1}  <${tag}> inverts under Smart Invert`);
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return sites;
}

export default {
  catches: 'a photo or map surface that iOS Smart Invert turns into a negative',
  pathspec: ['src'],
  check(sources) {
    const out = [];
    for (const file of INVERT_EXEMPT) {
      if (!sources.has(file)) out.push(`${file}  is gone: remove it from the exemptions`);
    }
    for (const [file, text] of sources) {
      if (!file.endsWith('.tsx') || TESTS.test(file) || INVERT_EXEMPT.includes(file)) continue;
      out.push(...invertUnprotectedSites(file, text));
    }
    return out;
  },
  fix: 'set accessibilityIgnoresInvertColors on the WebView or Image, or on the View around it',
};
