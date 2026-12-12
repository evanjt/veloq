#!/usr/bin/env node
// Find the reads of a variant-mocked module that a merged test file makes as it loads.
//
//   node measure/test-suite-census/variantCaptures.mjs FILE...
//
// A module mocked through `src/__tests__/__shared__/moduleVariants.ts` answers each read with the
// variant selected at that moment. A file is collected before any `beforeAll` runs, so a read at
// load time (`const { engine } = require('veloqrs')`, `const fn = imported as jest.Mock`) sees the
// initial variant and keeps it. A block that selects another variant then asserts against the
// initial one's mocks, and can pass only because an earlier block called them.
//
// Each line names a read at load time that a block selecting another variant uses. A read of a
// value every variant shares (an enum member, a constant string) is harmless and is listed too:
// read the line and the variants before changing anything. Reading the module object itself is
// not a capture: `const veloqrs = require('veloqrs')` is the live stand-in.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const DESCRIBES = new Set(['describe', 'vaultDescribe', 'fdescribe', 'xdescribe']);
const LOADERS = new Set(['require', 'jest.requireMock']);

const calleeName = (call) => {
  let head = call.expression;
  while (ts.isPropertyAccessExpression(head) || ts.isCallExpression(head)) head = head.expression;
  return ts.isIdentifier(head) ? head.text : undefined;
};

const isNameOf = (node) =>
  (ts.isPropertyAccessExpression(node.parent) ||
    ts.isPropertyAssignment(node.parent) ||
    ts.isPropertySignature(node.parent)) &&
  node.parent.name === node;

const unwrap = (node) => {
  let inner = node;
  while (ts.isAsExpression(inner) || ts.isParenthesizedExpression(inner)) inner = inner.expression;
  return inner;
};

/** The specifier a `require` or `jest.requireMock` of a variant module loads, or undefined. */
const loaded = (node, initial) =>
  ts.isCallExpression(node) &&
  node.arguments.length === 1 &&
  ts.isStringLiteral(node.arguments[0]) &&
  LOADERS.has(node.expression.getText()) &&
  initial.has(node.arguments[0].text)
    ? node.arguments[0].text
    : undefined;

/** Whether `node`, which evaluates to a whole module, is read through rather than held. */
const readThrough = (node) => {
  let outer = node;
  while (
    outer.parent &&
    (ts.isAsExpression(outer.parent) || ts.isParenthesizedExpression(outer.parent))
  )
    outer = outer.parent;
  const p = outer.parent;
  if (!p) return false;
  if (
    (ts.isPropertyAccessExpression(p) || ts.isElementAccessExpression(p)) &&
    p.expression === outer
  )
    return true;
  if (ts.isVariableDeclaration(p) && p.initializer === outer && !ts.isIdentifier(p.name))
    return true;
  return ts.isSpreadElement(p) || ts.isSpreadAssignment(p);
};

/** Whether `node` is evaluated while the file is collected: inside no function but a describe's. */
export const atLoad = (node) => {
  for (let p = node.parent; p; p = p.parent) {
    if (!ts.isFunctionLike(p)) continue;
    const call = p.parent;
    if (call && ts.isCallExpression(call) && DESCRIBES.has(calleeName(call))) continue;
    return false;
  }
  return true;
};

const boundNames = (name, out = []) => {
  if (ts.isIdentifier(name)) out.push(name.text);
  else if (ts.isObjectBindingPattern(name) || ts.isArrayBindingPattern(name))
    for (const element of name.elements)
      if (!ts.isOmittedExpression(element)) boundNames(element.name, out);
  return out;
};

export const variantCaptures = (file, text = readFileSync(file, 'utf8')) =>
  variantCaptureFindings(file, text).map((finding) => finding.message);

/**
 * The same findings with the position, among the file's top-level blocks, of the block each one
 * falls in (-1 outside any).
 */
export function variantCaptureFindings(file, text = readFileSync(file, 'utf8')) {
  const kind = file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, kind);
  const line = (node) => sf.getLineAndCharacterOfPosition(node.getStart()).line + 1;

  // spec -> initial variant, from each `jest.mock(spec, () => ...variants(spec, [...], n?))`
  const initial = new Map();
  for (const st of sf.statements) {
    if (!ts.isExpressionStatement(st) || !ts.isCallExpression(st.expression)) continue;
    if (st.expression.expression.getText() !== 'jest.mock') continue;
    const [spec, factory] = st.expression.arguments;
    const source = factory?.getText() ?? '';
    if (!ts.isStringLiteral(spec) || !source.includes('.variants(')) continue;
    const given = source.match(/\],\s*(\d+)\s*\)\s*\)?\s*$/);
    initial.set(spec.text, given ? Number(given[1]) : 0);
  }
  if (!initial.size) return [];

  // names an import binds to one export of a variant module; names that hold the whole module
  const exported = new Map();
  const wholes = new Map();
  for (const st of sf.statements) {
    if (!ts.isImportDeclaration(st) || !initial.has(st.moduleSpecifier.text)) continue;
    const clause = st.importClause;
    if (!clause || clause.isTypeOnly) continue;
    const spec = st.moduleSpecifier.text;
    if (clause.name) exported.set(clause.name.text, spec);
    const named = clause.namedBindings;
    if (named && ts.isNamespaceImport(named)) wholes.set(named.name.text, spec);
    else if (named)
      for (const element of named.elements)
        if (!element.isTypeOnly) exported.set(element.name.text, spec);
  }
  (function findWholes(node) {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) {
      const spec = loaded(unwrap(node.initializer), initial);
      if (spec) wholes.set(node.name.text, spec);
    }
    ts.forEachChild(node, findWholes);
  })(sf);

  // each top-level block and the variant it selects of each module
  const blocks = [];
  for (const st of sf.statements) {
    if (!ts.isExpressionStatement(st) || !ts.isCallExpression(st.expression)) continue;
    if (!DESCRIBES.has(calleeName(st.expression))) continue;
    const selects = new Map();
    for (const m of st.getText().matchAll(/useVariant\(\s*'([^']+)',\s*(\d+)\s*\)/g))
      if (!selects.has(m[1])) selects.set(m[1], Number(m[2]));
    blocks.push({ node: st, selects });
  }
  const blockOf = (node) => blocks.find((b) => node.pos >= b.node.pos && node.end <= b.node.end);
  const another = (block, spec) =>
    block !== undefined && (block.selects.get(spec) ?? initial.get(spec)) !== initial.get(spec);

  // a name declared at the top level from a read at load time, and the module it was read from
  const captured = new Map();
  const readOf = (node) => {
    if (ts.isIdentifier(node) && !isNameOf(node)) {
      if (wholes.has(node.text) && readThrough(node)) return wholes.get(node.text);
      if (
        exported.has(node.text) &&
        !ts.isImportSpecifier(node.parent) &&
        !ts.isImportClause(node.parent)
      )
        return exported.get(node.text);
      if (
        captured.has(node.text) &&
        !ts.isBindingElement(node.parent) &&
        !ts.isVariableDeclaration(node.parent)
      )
        return captured.get(node.text);
    }
    const spec = loaded(node, initial);
    return spec && readThrough(node) ? spec : undefined;
  };

  const found = new Map();
  const note = (node, message) => found.set(message, blocks.indexOf(blockOf(node)));
  // a capture derived from another is found on a later pass
  for (let pass = 0; pass < 3; pass++) {
    (function walk(node) {
      const spec = readOf(node);
      if (spec && atLoad(node)) {
        let holder = node;
        while (holder && !ts.isVariableDeclaration(holder) && !ts.isStatement(holder))
          holder = holder.parent;
        if (holder && ts.isVariableDeclaration(holder) && !blockOf(holder))
          for (const name of boundNames(holder.name)) captured.set(name, spec);
        const block = blockOf(node);
        if (another(block, spec))
          note(
            node,
            `${file}:${line(node)} reads ${spec} as the file loads: ${node.getText().slice(0, 60)}`
          );
      }
      ts.forEachChild(node, walk);
    })(sf);
  }
  (function walk(node) {
    if (ts.isIdentifier(node) && captured.has(node.text) && !isNameOf(node)) {
      const spec = captured.get(node.text);
      if (another(blockOf(node), spec))
        note(node, `${file}:${line(node)} uses ${node.text}, read from ${spec} as the file loaded`);
    }
    ts.forEachChild(node, walk);
  })(sf);
  return [...found].map(([message, block]) => ({ message, block }));
}

if (process.argv[1] === fileURLToPath(import.meta.url))
  for (const file of process.argv.slice(2))
    for (const finding of variantCaptures(file)) console.log(finding);
