// Scratch measurement: collects literal route strings handed to the navigation
// wrappers, to `router.*`, to an `href` prop or to a `pathname:` property under
// src/ (tests excluded), and resolves each against the route files in src/app.
// Usage: node measure/route-literals/check-route-literals.mjs [--tests]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const appRoot = path.join(root, 'src/app');
const withTests = process.argv.includes('--tests');

function walk(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (/\.tsx?$/.test(e.name)) out.push(p);
  }
  return out;
}

// One regex per route file: groups dropped, [x] one part, [...x] any tail.
const routes = [];
for (const file of walk(appRoot)) {
  const relPath = path.relative(appRoot, file).replace(/\.tsx?$/, '');
  if (/(^|\/)(_layout|[^/]*\+[^/]*)$/.test(relPath)) continue;
  const parts = relPath
    .split('/')
    .filter((p) => !/^\(.*\)$/.test(p))
    .filter((p, i, a) => !(p === 'index' && i === a.length - 1));
  const source = parts
    .map((p) =>
      /^\[\.\.\..+\]$/.test(p)
        ? '.+'
        : /^\[.+\]$/.test(p)
          ? '[^/]+'
          : p.replace(/[.*+?^${}()|\\]/g, '\\$&')
    )
    .join('/');
  routes.push({ file: relPath, re: new RegExp(`^/${source}/?$`), literal: `/${parts.join('/')}` });
}

const WRAPPERS = new Set(['navigateTo', 'replaceTo', 'returnTo', 'navigateTab']);
const ROUTER = new Set(['push', 'replace', 'navigate', 'dismissTo', 'prefetch', 'setParams']);
const HOLE = '\u0000';

function textOf(node) {
  if (ts.isStringLiteralLike(node)) return node.text;
  if (ts.isTemplateExpression(node))
    return node.head.text + node.templateSpans.map((s) => HOLE + s.literal.text).join('');
  return null;
}

function resolves(raw) {
  let p = raw.split(/[?#]/)[0];
  // A hole stands for one path part; a hole in the query is already cut.
  p = p.replaceAll(HOLE, 'x');
  if (p === '') return true;
  // `pathname: '/section/[id]'` names the route file itself.
  return routes.some((r) => r.re.test(p) || r.literal === p);
}

const seen = [];
const skipped = [];
for (const file of walk(path.join(root, 'src'))) {
  const inTests = file.includes('/__tests__/') || /\.test\.tsx?$/.test(file);
  if (inTests !== withTests) continue;
  const sf = ts.createSourceFile(file, fs.readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true);
  const record = (kind, node) => {
    const line = sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
    const where = `${path.relative(root, file)}:${line}`;
    const text = textOf(node);
    if (text === null) skipped.push({ kind, where });
    else if (/^(https?:|mailto:|veloq:|\.|#)/.test(text)) return;
    else seen.push({ kind, where, text });
  };
  const visit = (node) => {
    if (ts.isCallExpression(node) && node.arguments.length > 0) {
      const callee = node.expression;
      const wrapper = ts.isIdentifier(callee) && WRAPPERS.has(callee.text);
      const direct =
        ts.isPropertyAccessExpression(callee) &&
        ts.isIdentifier(callee.expression) &&
        callee.expression.text === 'router' &&
        ROUTER.has(callee.name.text) &&
        callee.name.text !== 'setParams';
      if (wrapper || direct) {
        const arg = node.arguments[0];
        const kind = wrapper ? callee.text : `router.${callee.name.text}`;
        if (ts.isObjectLiteralExpression(arg)) {
          const prop = arg.properties.find(
            (q) => ts.isPropertyAssignment(q) && q.name.getText(sf) === 'pathname'
          );
          if (prop) record(`${kind} pathname`, prop.initializer);
          else skipped.push({ kind, where: path.relative(root, file) });
        } else record(kind, arg);
      }
    }
    if (ts.isJsxAttribute(node) && node.name.getText(sf) === 'href' && node.initializer) {
      const init = ts.isJsxExpression(node.initializer)
        ? node.initializer.expression
        : node.initializer;
      if (init && (ts.isStringLiteralLike(init) || ts.isTemplateExpression(init)))
        record('href', init);
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
}

const bad = seen.filter((s) => !resolves(s.text));
const byKind = {};
for (const s of seen) byKind[s.kind] = (byKind[s.kind] ?? 0) + 1;
console.log(`route files: ${routes.length}`);
console.log(`literal sites checked: ${seen.length}`, byKind);
console.log(`non-literal arguments (not checkable by a literal guard): ${skipped.length}`);
const skipKind = {};
for (const s of skipped) skipKind[s.kind] = (skipKind[s.kind] ?? 0) + 1;
console.log(skipKind);
console.log(`unresolved: ${bad.length}`);
for (const b of bad)
  console.log(`  ${b.where}: ${b.kind} ${JSON.stringify(b.text.replaceAll(HOLE, '${…}'))}`);
