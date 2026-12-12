// The navigation call matcher the route guards read: which call is a navigation call, by the name
// it is made under. A bare call `navigateTo(...)` is named by its identifier, and a call on the
// router is named `router.<method>`. Each guard decides which names it judges, so a guard that
// reads only pushes does not judge a replace.

import ts from 'typescript';

/**
 * The name a call expression is made under: `navigateTo` for a bare call, `router.push` for a
 * method call on `router`, and null for any other expression.
 */
export function navigationCallName(node) {
  if (!ts.isCallExpression(node)) return null;
  const callee = node.expression;
  if (ts.isIdentifier(callee)) return callee.text;
  if (ts.isPropertyAccessExpression(callee) && ts.isIdentifier(callee.expression)) {
    return callee.expression.text === 'router' ? `router.${callee.name.text}` : null;
  }
  return null;
}
