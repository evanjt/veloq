#!/usr/bin/env node
// A `t()` call's options name the placeholders its en-GB string holds.
//
// i18next leaves a `{{name}}` it was not given in the words, so a call that passes `activities` to
// a string holding `{{rides}}` shows the braces, and a call that passes `count` to a string with
// no plural form and no `{{count}}` shows the wrong words. The locale lints hold each translation
// to en-GB, and nothing held the callers, so a copy sweep that renamed a placeholder left them
// behind.
//
// Refused, in a non-test source file under src/ or web/, for a `t()` call whose first argument is
// a literal key that en-GB resolves to a string or to plural forms, and whose second argument is an
// object literal, when the object does not pass a placeholder the string holds: a `{{name}}` the
// string reads that the call leaves out shows its braces, and a plural whose call omits `count`
// shows the key. Only the missing side is judged. An option the call passes that the string does
// not read is harmless to i18next and is not refused. A call that spreads or computes a key is not
// read, since its options cannot be named. A built key is not read, nor is a key en-GB does not
// resolve: lint:translation-keys judges those.
//
// Usage: node scripts/lint-i18n-call-params.mjs [--root DIR]

import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, relative } from 'node:path';

import { refuseEmptyListing, treeView } from './lib/indexedSources.mjs';
import { guardRoot } from './lib/guardArgs.mjs';

const nodeRequire = createRequire(import.meta.url);
const ts = nodeRequire('typescript');

const root = guardRoot(import.meta.url);

const REFERENCE = 'src/i18n/locales/en-GB.json';
const SOURCES = ['src', 'web'];
const PLURAL_FORMS = ['zero', 'one', 'two', 'few', 'many', 'other'];
const PLACEHOLDER = /\{\{\s*-?\s*([A-Za-z_][\w.]*)/g;
const TEST_FILE = /(^|\/)__tests__\/|\.test\.[cm]?[jt]sx?$/;

/** Every leaf of the reference bundle by dotted path. */
function flatten(node, prefix = '', out = new Map()) {
  for (const [key, child] of Object.entries(node)) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (child !== null && typeof child === 'object' && !Array.isArray(child)) {
      flatten(child, path, out);
    } else {
      out.set(path, child);
    }
  }
  return out;
}

/** The top-level names a string's `{{name}}` placeholders read. */
function placeholdersOf(text) {
  return new Set([...text.matchAll(PLACEHOLDER)].map((match) => match[1].split('.')[0]));
}

/**
 * What a literal key takes: the placeholders of its string, or of its plural forms with `count`
 * required. Null when en-GB does not resolve the key to text.
 */
function contractFor(leaves, key) {
  const text = leaves.get(key);
  if (typeof text === 'string') return { plural: false, names: placeholdersOf(text) };
  const forms = PLURAL_FORMS.map((form) => leaves.get(`${key}_${form}`)).filter(
    (value) => typeof value === 'string'
  );
  if (forms.length === 0) return null;
  const names = new Set();
  for (const form of forms) for (const name of placeholdersOf(form)) names.add(name);
  return { plural: true, names };
}

/** The option names an object literal passes, and whether it passes any it cannot name. */
function passedOptions(object) {
  const names = new Set();
  let open = false;
  for (const property of object.properties) {
    const named =
      (ts.isPropertyAssignment(property) || ts.isShorthandPropertyAssignment(property)) &&
      (ts.isIdentifier(property.name) || ts.isStringLiteral(property.name));
    if (named) names.add(property.name.text);
    else open = true;
  }
  return { names, open };
}

/** The guard's findings for one file: each names the line and what the call gets wrong. */
function judgeFile(rel, text, leaves) {
  const findings = [];
  const sf = ts.createSourceFile(rel, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const report = (node, message) =>
    findings.push({
      where: `${rel}:${sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1}`,
      message,
    });

  const isT = (node) => {
    if (!ts.isCallExpression(node)) return false;
    const callee = node.expression;
    if (ts.isIdentifier(callee)) return callee.text === 't';
    return ts.isPropertyAccessExpression(callee) && callee.name.text === 't';
  };

  const judgeCall = (call) => {
    const [keyArg, optionsArg] = call.arguments;
    if (!keyArg || !optionsArg || !ts.isObjectLiteralExpression(optionsArg)) return;
    if (!ts.isStringLiteral(keyArg) && !ts.isNoSubstitutionTemplateLiteral(keyArg)) return;
    const key = keyArg.text;
    const contract = contractFor(leaves, key);
    if (!contract) return;

    const params = new Set(contract.names);
    if (contract.plural) params.add('count');
    const { names: passed, open } = passedOptions(optionsArg);
    const missing = open ? [] : [...params].filter((name) => !passed.has(name));
    if (missing.length > 0) {
      report(call, `${key} does not pass ${missing.join(', ')}, which the en-GB string holds.`);
    }
  };

  const visit = (node) => {
    if (isT(node)) judgeCall(node);
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return findings;
}

const reference = JSON.parse(readFileSync(join(root, REFERENCE), 'utf8'));
const leaves = flatten(reference);

const view = treeView(root, SOURCES);
const paths = SOURCES.flatMap((dir) =>
  view.files(join(root, dir), (rel) => /\.tsx?$/.test(rel) && !TEST_FILE.test(rel))
);
refuseEmptyListing(
  new Map(paths.map((path) => [path, view.text(path)])),
  'i18n call parameter guard'
);

const findings = [];
for (const path of paths) {
  const rel = relative(root, path).split('\\').join('/');
  findings.push(...judgeFile(rel, view.text(path), leaves));
}

if (findings.length > 0) {
  console.error(
    `i18n call parameters: ${findings.length} to fix. Pass the placeholders the en-GB string holds, under their names.\n`
  );
  for (const f of findings) console.error(`  ${f.where}  ${f.message}`);
  process.exit(1);
}

console.log('i18n call parameters: every t() call passes the placeholders its en-GB string holds.');
