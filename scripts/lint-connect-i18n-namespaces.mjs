#!/usr/bin/env node
// The connect page's locale chunk carries only the namespaces listed in `web/connect/namespaces.json`
// (`scripts/build-connect-page.mjs` builds each chunk from that list). A key read under any other
// namespace comes back as the key itself, so an athlete reads a raw key on a card or an Undo toast.
//
// Refused, in a source file under `web/connect/`:
//   - a key, literal or template, whose namespace the list does not carry;
//   - a template key whose prefix matches no key in the reference locale;
//   - a literal key that a `t()` call reads and the reference locale does not resolve. A plural
//     form counts as resolved.
// A key-shaped string outside a `t()` call is judged only when the reference locale resolves it,
// since a value or a constant can hold a key that a `t()` call reads later. Text that is not a
// key, a file name for instance, is left alone.
//
// Usage: node scripts/lint-connect-i18n-namespaces.mjs [--root DIR]

import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, relative } from 'node:path';

import { refuseEmptyListing, treeView } from './lib/indexedSources.mjs';

const nodeRequire = createRequire(import.meta.url);
const ts = nodeRequire('typescript');

const args = process.argv.slice(2);
const rootAt = args.indexOf('--root');
const root = rootAt === -1 ? process.cwd() : args[rootAt + 1];

const SOURCE = 'web/connect';
const NAMESPACES = 'web/connect/namespaces.json';
const REFERENCE = 'src/i18n/locales/en-GB.json';
const PLURALS = ['zero', 'one', 'two', 'few', 'many', 'other'];
const KEY = /^[A-Za-z][A-Za-z0-9_]*(?:\.[A-Za-z0-9_]+)+$/;
const PREFIX = /^[A-Za-z][A-Za-z0-9_]*(?:\.[A-Za-z0-9_]+)*\.[A-Za-z0-9_]*$/;

/** Every dotted path to a leaf of the reference locale. */
function leafPaths(node, path = '') {
  if (node !== null && typeof node === 'object') {
    return Object.entries(node).flatMap(([name, child]) =>
      leafPaths(child, path ? `${path}.${name}` : name)
    );
  }
  return [path];
}

/** True when the dotted key names a leaf of the reference locale, directly or as a plural form. */
function resolves(reference, key) {
  const parts = key.split('.');
  const last = parts.pop();
  const leaf = (name) => {
    let node = reference;
    for (const part of [...parts, name]) {
      if (node === null || typeof node !== 'object' || !(part in node)) return false;
      node = node[part];
    }
    return node === null || typeof node !== 'object';
  };
  return leaf(last) || PLURALS.some((plural) => leaf(`${last}_${plural}`));
}

/**
 * The guard's findings for one file: each names the line, the text and, for a key the chunk does
 * not carry, its namespace.
 */
function judgeFile(rel, text, carried, reference, leaves) {
  const findings = [];
  const sf = ts.createSourceFile(rel, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const report = (node, message, namespace) =>
    findings.push({
      where: `${rel}:${sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1}`,
      message,
      namespace,
    });
  const topLevel = new Set(Object.keys(reference));

  const checkLiteral = (node, strict) => {
    const key = node.text;
    if (!KEY.test(key)) return;
    const namespace = key.split('.')[0];
    if (!strict && (!topLevel.has(namespace) || !resolves(reference, key))) return;
    if (!carried.has(namespace)) {
      report(
        node,
        `${key} is read from ${namespace}, which the connect chunk does not carry.`,
        namespace
      );
      return;
    }
    if (strict && !resolves(reference, key)) report(node, `${key} is not a key in ${REFERENCE}.`);
  };

  const checkTemplate = (node) => {
    const head = node.head.text;
    if (!PREFIX.test(head)) return;
    const namespace = head.split('.')[0];
    if (!topLevel.has(namespace)) return;
    if (!carried.has(namespace)) {
      report(
        node,
        `${head}… is read from ${namespace}, which the connect chunk does not carry.`,
        namespace
      );
      return;
    }
    if (!leaves.some((leaf) => leaf.startsWith(head))) {
      report(node, `${head}… matches no key in ${REFERENCE}.`);
    }
  };

  const isT = (node) => {
    if (!ts.isCallExpression(node)) return false;
    const callee = node.expression;
    if (ts.isIdentifier(callee)) return callee.text === 't';
    return ts.isPropertyAccessExpression(callee) && callee.name.text === 't';
  };

  // `strict` marks a subtree that a `t()` call reads as its key: its first argument.
  const visit = (node, strict) => {
    if (isT(node)) {
      node.arguments.forEach((arg, i) => visit(arg, i === 0));
      return;
    }
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
      checkLiteral(node, strict);
    } else if (ts.isTemplateExpression(node)) {
      checkTemplate(node);
    }
    ts.forEachChild(node, (child) => visit(child, strict));
  };
  visit(sf, false);
  return findings;
}

const carried = new Set(JSON.parse(readFileSync(join(root, NAMESPACES), 'utf8')));
const reference = JSON.parse(readFileSync(join(root, REFERENCE), 'utf8'));
const leaves = leafPaths(reference);

const view = treeView(root, [SOURCE]);
const paths = view.files(join(root, SOURCE), (rel) => /\.tsx?$/.test(rel));
refuseEmptyListing(
  new Map(paths.map((path) => [path, view.text(path)])),
  'Connect i18n namespace guard'
);

const findings = [];
for (const path of paths) {
  const rel = relative(root, path).split('\\').join('/');
  findings.push(...judgeFile(rel, view.text(path), carried, reference, leaves));
}

if (findings.length > 0) {
  const namespaces = [...new Set(findings.map((f) => f.namespace).filter(Boolean))].sort();
  console.error(
    `Connect i18n namespaces: ${findings.length} to fix. Add each namespace to ${NAMESPACES}, or read the key from one it carries.\n`
  );
  for (const f of findings) console.error(`  ${f.where}  ${f.message}`);
  if (namespaces.length > 0) {
    console.error(`\nNamespaces the connect chunk does not carry: ${namespaces.join(', ')}`);
  }
  process.exit(1);
}

console.log('Connect i18n namespaces: every key is carried by the connect chunk.');
