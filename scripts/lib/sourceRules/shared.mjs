// Helpers that more than one source rule reads, and the parse cache the rules share: a file is
// parsed at most once per script kind however many rules ask. A helper that only one rule reads
// lives in that rule's module.

import { createRequire } from 'node:module';

// The compiler takes most of this script's start-up, and most rules read lines
// of text and never parse. It loads on the first use.
export const nodeRequire = createRequire(import.meta.url);

export let compiler;

export const ts = new Proxy(
  {},
  {
    get: (_target, name) => {
      compiler ??= nodeRequire('typescript');
      return compiler[name];
    },
  }
);

export const parses = { requested: 0, performed: 0, repeated: 0 };

export const parsed = new Map();

export const parsedNames = new Set();

/**
 * `ts.createSourceFile` once per text and script kind however many rules ask.
 * A rule only reads the tree it gets back.
 */
export function parseSource(fileName, text, target, setParents, kind) {
  parses.requested += 1;
  let byText = parsed.get(kind);
  if (!byText) parsed.set(kind, (byText = new Map()));
  let sf = byText.get(text);
  if (sf === undefined) {
    sf = ts.createSourceFile(fileName, text, target, setParents, kind);
    byText.set(text, sf);
    parses.performed += 1;
    const identity = `${kind}\0${fileName}`;
    if (!/^x\.tsx?$/.test(fileName)) {
      if (parsedNames.has(identity)) parses.repeated += 1;
      parsedNames.add(identity);
    }
  }
  return sf;
}

export const TESTS = /(^|\/)(__tests__|__mocks__)\//;

/** Every line of `text` matching `pattern`, as `file:line  text`. */
export function linesMatching(file, text, pattern) {
  const out = [];
  text.split('\n').forEach((line, i) => {
    if (pattern.test(line)) out.push(`${file}:${i + 1}  ${line.trim()}`);
  });
  return out;
}

/** The object literal a `const <name> ... = { ... }` is initialised with. */
export function objectLiteral(text, name) {
  const sf = parseSource('x.ts', text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  let found = null;
  const visit = (node) => {
    if (
      ts.isVariableDeclaration(node) &&
      ts.isIdentifier(node.name) &&
      node.name.text === name &&
      node.initializer
    ) {
      let init = node.initializer;
      while (ts.isAsExpression(init) || ts.isSatisfiesExpression(init)) init = init.expression;
      if (ts.isObjectLiteralExpression(init)) found = init;
    }
    if (!found) ts.forEachChild(node, visit);
  };
  visit(sf);
  return found;
}

export function propertyName(property) {
  const name = property.name;
  if (!name) return null;
  if (ts.isIdentifier(name) || ts.isStringLiteralLike(name)) return name.text;
  return null;
}

export function jsxAttribute(element, name) {
  return element.attributes.properties.find(
    (attr) => ts.isJsxAttribute(attr) && ts.isIdentifier(attr.name) && attr.name.text === name
  );
}

/** The files a rule names, each of which has to be tracked. */
export function named(sources, files) {
  const missing = files.filter((file) => !sources.has(file));
  return missing.map((file) => `${file}  is named by this rule and is not tracked`);
}
