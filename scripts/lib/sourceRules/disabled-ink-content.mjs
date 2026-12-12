import { TESTS, parseSource, propertyName, ts } from './shared.mjs';

const DISABLED_INK = /\b(?:colors|darkColors)\.(?:textDisabled|border)\b/;

const NAMES_DISABLED = /disabled/i;

/**
 * The expression a node sets as the colour of text or an icon: a JSX `color`
 * prop, or a `color` field inside a `StyleSheet.create` body or a `style` prop.
 */
function inkValue(node) {
  if (ts.isJsxAttribute(node) && node.name.getText() === 'color') {
    const init = node.initializer;
    return init && ts.isJsxExpression(init) ? init.expression : undefined;
  }
  if (!ts.isPropertyAssignment(node) || propertyName(node) !== 'color') return undefined;
  for (let at = node.parent; at; at = at.parent) {
    if (ts.isJsxAttribute(at)) return at.name.getText() === 'style' ? node.initializer : undefined;
    if (
      ts.isCallExpression(at) &&
      at.expression.getText().replace(/\s/g, '') === 'StyleSheet.create'
    ) {
      return node.initializer;
    }
  }
  return undefined;
}

/** Every `colors.<token>` or `darkColors.<token>` read of a disabled-grade ink in `value`. */
function disabledInkReads(value) {
  const reads = [];
  const visit = (node) => {
    if (ts.isPropertyAccessExpression(node) && DISABLED_INK.test(node.getText())) {
      reads.push(node);
      return;
    }
    ts.forEachChild(node, visit);
  };
  visit(value);
  return reads;
}

/**
 * Whether a condition holds when something is disabled: true when it names a
 * disabled state, false when it negates one, undefined when it names none.
 */
function disabledPolarity(condition) {
  let negated = false;
  let at = condition;
  while (ts.isParenthesizedExpression(at) || ts.isPrefixUnaryExpression(at)) {
    if (ts.isPrefixUnaryExpression(at)) {
      if (at.operator !== ts.SyntaxKind.ExclamationToken) break;
      negated = !negated;
      at = at.operand;
    } else at = at.expression;
  }
  if (!NAMES_DISABLED.test(at.getText())) return undefined;
  return !negated;
}

/**
 * Whether a read sits on the side of a branch taken for a disabled state, or in
 * a style whose key names one. Walks from the read up to the node that sets it.
 */
function guardedByDisabled(read, setter) {
  let child = read;
  for (let at = read.parent; at; child = at, at = at.parent) {
    if (ts.isConditionalExpression(at) && child !== at.condition) {
      const when = disabledPolarity(at.condition);
      if (when !== undefined && child === (when ? at.whenTrue : at.whenFalse)) return true;
    }
    if (
      ts.isBinaryExpression(at) &&
      at.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken &&
      child === at.right &&
      disabledPolarity(at.left) === true
    ) {
      return true;
    }
    if (ts.isPropertyAssignment(at) && at !== setter && NAMES_DISABLED.test(propertyName(at) ?? ''))
      return true;
    if (ts.isJsxAttribute(at) || ts.isCallExpression(at)) return false;
  }
  return false;
}

// `textDisabled` is exempt from the text contrast bar only because it marks
// an inactive control, and `divider` and `border` are lines, not ink. Drawn
// as the colour of text or an icon anywhere else they put live content under
// the bar. A use is in bounds inside a branch whose condition names a
// disabled state, or in a style whose key does.
// It reads the token by name, so a site that reaches one through a local or
// a theme field is invisible to it.
export default {
  catches: 'disabled-grade ink on live content',
  pathspec: ['src'],
  check(sources) {
    const out = [];
    for (const [file, text] of sources) {
      if (!/\.tsx?$/.test(file) || TESTS.test(file) || file.startsWith('src/theme/')) continue;
      if (!DISABLED_INK.test(text)) continue;
      const sf = parseSource(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
      const visit = (node) => {
        const value = inkValue(node);
        if (value) {
          for (const token of disabledInkReads(value)) {
            if (!guardedByDisabled(token, node)) {
              const { line } = sf.getLineAndCharacterOfPosition(token.getStart(sf));
              out.push(`${file}:${line + 1}  colours content with ${token.getText(sf)}`);
            }
          }
        }
        ts.forEachChild(node, visit);
      };
      visit(sf);
    }
    return out;
  },
  fix: 'draw live content in textSecondary, and keep textDisabled for a branch on a disabled state',
};
