// What counts as a chart given a height of its own: a numeric height on a chart, plot, sparkline
// or skeleton element, a chart height constant set to a number, or a chart component's height
// parameter defaulted to one. The heights come from the `chartHeight` family in
// `src/theme/chartConstants.ts`, chosen by the chart's job.

import ts from 'typescript';

const CHART_TAG = /(Chart|Plot|Sparkline|Skeleton|ErrorBoundary|SeasonComparison)/;
const HEIGHT_ATTR = /^(height|plotHeight|chartHeight)$/;
const HEIGHT_CONSTANT = /(CHART|PLOT|SPARK)[A-Z_]*HEIGHT$|^(CHART|PLOT)HEIGHT$/i;

function isNumeric(node) {
  if (!node) return false;
  if (ts.isNumericLiteral(node)) return true;
  if (ts.isParenthesizedExpression(node)) return isNumeric(node.expression);
  if (ts.isPrefixUnaryExpression(node)) return isNumeric(node.operand);
  if (ts.isBinaryExpression(node)) return isNumeric(node.left) && isNumeric(node.right);
  return false;
}

function tagName(node) {
  return node.tagName.getText();
}

/** The 1-based lines in `text` that give a chart a numeric height. */
export function chartHeightSites(text, file = 'file.tsx', { chartFile = false } = {}) {
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const lines = new Set();
  const flag = (node) => lines.add(sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1);
  const visit = (node) => {
    if (
      ts.isJsxAttribute(node) &&
      HEIGHT_ATTR.test(node.name.getText()) &&
      node.initializer &&
      ts.isJsxExpression(node.initializer) &&
      isNumeric(node.initializer.expression)
    ) {
      const element = node.parent.parent;
      if (
        (ts.isJsxOpeningElement(element) || ts.isJsxSelfClosingElement(element)) &&
        CHART_TAG.test(tagName(element))
      ) {
        flag(node);
      }
    } else if (
      ts.isVariableDeclaration(node) &&
      ts.isIdentifier(node.name) &&
      HEIGHT_CONSTANT.test(node.name.text) &&
      isNumeric(node.initializer)
    ) {
      flag(node);
    } else if (
      chartFile &&
      ts.isBindingElement(node) &&
      ts.isIdentifier(node.name) &&
      HEIGHT_ATTR.test(node.name.text) &&
      isNumeric(node.initializer)
    ) {
      flag(node);
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return [...lines].sort((a, b) => a - b);
}
