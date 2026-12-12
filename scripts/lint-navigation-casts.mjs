#!/usr/bin/env node
// A route reaches a navigation call typed as the router's `Href`, so a route the generated list
// does not declare fails to compile at the call. A cast on that argument, `as Href`, `as never`
// or an angle-bracket assertion, or a ts-expect-error or ts-ignore directive over it, switches the
// check off for that call, and the route then compiles after its file is renamed or deleted.
//
// The guard refuses any of those on the first argument of a navigation call under `src/`, outside
// tests, and an `as Href` anywhere outside the file that owns `routeFromData`, the one place a route
// that arrives as data crosses into a navigation call. The call names are the wrappers in
// `src/shared/app/navigation.ts` and the router methods they stand for.

import { join, relative } from 'node:path';
import ts from 'typescript';

import { treeView } from './lib/indexedSources.mjs';
import { guardRoot } from './lib/guardArgs.mjs';
import { navigationCallName } from './lib/navigationCalls.mjs';

const root = guardRoot(import.meta.url);
const tree = treeView(root, ['src']);
const BOUNDARY = 'src/shared/app/entryRoutes.ts';
const WRAPPERS = new Set([
  'navigateTo',
  'replaceTo',
  'returnTo',
  'navigateTab',
  'router.push',
  'router.replace',
  'router.navigate',
  'router.dismissTo',
]);
const DIRECTIVE = /@ts-(expect-error|ignore)\b/;
// A file that names none of these cannot hold a call or a cast the guard judges.
const MENTIONS = /\b(navigateTo|replaceTo|returnTo|navigateTab|router|Href)\b/;

const rel = (file) => relative(root, file).split('\\').join('/');

const isTest = (path) => /(^|\/)__tests__\//.test(path) || /\.test\.tsx?$/.test(path);

const isSource = (path) => /\.tsx?$/.test(path) && !/\.d\.ts$/.test(path) && !isTest(path);

const unwrap = (node) => {
  let current = node;
  while (ts.isParenthesizedExpression(current)) current = current.expression;
  return current;
};

const isAssertion = (node) => ts.isAsExpression(node) || ts.isTypeAssertionExpression(node);

const isHrefAssertion = (node) =>
  isAssertion(node) &&
  ts.isTypeReferenceNode(node.type) &&
  ts.isIdentifier(node.type.typeName) &&
  node.type.typeName.text === 'Href';

// The expressions a navigation argument hands the router: the argument itself, and the
// `pathname` of an object argument.
function routeExpressions(arg) {
  const expressions = [arg];
  const literal = unwrap(arg);
  if (ts.isObjectLiteralExpression(literal)) {
    for (const prop of literal.properties) {
      if (ts.isPropertyAssignment(prop) && prop.name.getText() === 'pathname') {
        expressions.push(prop.initializer);
      }
    }
  }
  return expressions;
}

// A directive suppresses the error on the line after its comment, so one on the line above the
// argument, or on the argument's own line before it, applies to the argument.
function directiveOver(sf, text, call, arg) {
  const lineOf = (pos) => sf.getLineAndCharacterOfPosition(pos).line + 1;
  const argStart = arg.getStart(sf);
  const argLine = lineOf(argStart);
  for (const pos of new Set([call.getFullStart(), arg.getFullStart()])) {
    for (const comment of ts.getLeadingCommentRanges(text, pos) ?? []) {
      if (!DIRECTIVE.test(text.slice(comment.pos, comment.end))) continue;
      const endLine = lineOf(comment.end);
      const startLine = lineOf(comment.pos);
      if (endLine === argLine - 1 || (startLine === argLine && comment.end <= argStart)) {
        return true;
      }
    }
  }
  return false;
}

function failuresIn(file, text) {
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  const lineOf = (node) => sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
  const found = [];
  const reported = new Set();

  const visit = (node) => {
    const name = navigationCallName(node);
    if (name !== null && WRAPPERS.has(name) && node.arguments.length > 0) {
      const arg = node.arguments[0];
      for (const expression of routeExpressions(arg)) {
        const target = unwrap(expression);
        if (!isAssertion(target) || reported.has(target)) continue;
        reported.add(target);
        found.push(
          `${rel(file)}:${lineOf(target)}: ${name} is given a cast route, which switches the ` +
            `typed-route check off for the call; pass the route as Href, or through routeFromData ` +
            `in ${BOUNDARY}`
        );
      }
      if (directiveOver(sf, text, node, arg)) {
        found.push(
          `${rel(file)}:${lineOf(arg)}: a ts-expect-error or ts-ignore directive suppresses the ` +
            `typed-route check on the route ${name} is given; pass the route through routeFromData ` +
            `in ${BOUNDARY}`
        );
      }
    }
    if (isHrefAssertion(node) && rel(file) !== BOUNDARY && !reported.has(node)) {
      reported.add(node);
      found.push(
        `${rel(file)}:${lineOf(node)}: as Href outside ${BOUNDARY}, the file that owns ` +
          'routeFromData; pass the route through routeFromData'
      );
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return found;
}

const failures = [];
for (const file of tree.files(join(root, 'src'), isSource).sort()) {
  const text = tree.text(file) ?? '';
  if (!MENTIONS.test(text)) continue;
  failures.push(...failuresIn(file, text));
}

if (failures.length > 0) {
  console.error(failures.join('\n'));
  process.exit(1);
}
