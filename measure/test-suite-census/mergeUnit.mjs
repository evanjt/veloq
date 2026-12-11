#!/usr/bin/env node
// Merge the test files of one unit into one file, when their top-level code agrees.
//
//   node measure/test-suite-census/mergeUnit.mjs OUT.test.tsx FILE FILE...
//
// Imports and `jest.mock` calls are hoisted and de-duplicated by text. A top-level declaration stays at the top
// when its name is new, and is shared when its text is identical. Every file's remaining top-level calls
// (describe, it, hooks) go into one `describe` named for the file, so a hook stays inside its own cases.
// Anything that cannot be merged without changing what a test sees (a clashing import name, a mock of one module
// written two ways, a declaration of one name written two ways, a top-level statement of an unknown shape)
// is a refusal: the script prints why, writes nothing and exits 1.
import { readFileSync, writeFileSync } from 'node:fs';
import { basename } from 'node:path';
import ts from 'typescript';

const [out, ...inputs] = process.argv.slice(2);
if (!out || inputs.length < 2) {
  console.error('usage: mergeUnit.mjs OUT FILE FILE...');
  process.exit(2);
}

const refuse = (why) => {
  console.error(`refused: ${why}`);
  process.exit(1);
};

const HOOKS = new Set(['describe', 'it', 'test', 'beforeEach', 'afterEach', 'beforeAll', 'afterAll', 'vaultIt', 'vaultTest', 'vaultDescribe']);

const imports = new Map();
const sideEffects = new Set();
const importNames = new Map(); // local name -> text
const mocks = new Map(); // module specifier -> text
const mockOrder = [];
const decls = new Map(); // declared name -> text
const declOrder = [];
const bodies = [];

function localNames(node) {
  const c = node.importClause;
  const names = [];
  if (!c) return names;
  if (c.name) names.push(c.name.text);
  if (c.namedBindings) {
    if (ts.isNamespaceImport(c.namedBindings)) names.push(c.namedBindings.name.text);
    else for (const e of c.namedBindings.elements) names.push(e.name.text);
  }
  return names;
}

function declaredNames(stmt) {
  const names = [];
  const bind = (n) => {
    if (ts.isIdentifier(n)) names.push(n.text);
    else if (ts.isObjectBindingPattern(n) || ts.isArrayBindingPattern(n)) n.elements.forEach((e) => !ts.isOmittedExpression(e) && bind(e.name));
  };
  if (ts.isVariableStatement(stmt)) stmt.declarationList.declarations.forEach((d) => bind(d.name));
  else if ((ts.isFunctionDeclaration(stmt) || ts.isClassDeclaration(stmt) || ts.isEnumDeclaration(stmt)) && stmt.name) names.push(stmt.name.text);
  else if (ts.isInterfaceDeclaration(stmt) || ts.isTypeAliasDeclaration(stmt)) names.push(stmt.name.text);
  return names;
}

const norm = (t) => t.replace(/\s+/g, ' ').trim();

for (const file of inputs) {
  const text = readFileSync(file, 'utf8');
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, file.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const stem = basename(file).replace(/\.(vault\.)?test\.[tj]sx?$/, '');
  const body = [];
  let first = true;
  for (const stmt of sf.statements) {
    const full = text.slice(stmt.getFullStart(), stmt.end);
    const leading = text.slice(stmt.getFullStart(), stmt.getStart());
    const src = text.slice(stmt.getStart(), stmt.end);
    if (first && /^\s*\/\*[\s\S]*\*\/|^\s*\/\/[^\n]*/.test(leading)) {
      // A file's leading comment explains its cases; keep it above them.
      body.push(leading.trim());
    } else if (leading.trim() && !ts.isImportDeclaration(stmt)) {
      body.push(leading.trim());
    }
    first = false;
    if (ts.isImportDeclaration(stmt)) {
      const spec = stmt.moduleSpecifier.text;
      const c = stmt.importClause;
      if (!c) {
        sideEffects.add(spec);
        continue;
      }
      const typeOnly = c.isTypeOnly;
      const key = `${typeOnly ? 'type ' : ''}${spec}`;
      const entry = imports.get(key) ?? { spec, typeOnly, def: null, ns: null, named: new Map() };
      imports.set(key, entry);
      const claim = (local, as) => {
        const prior = importNames.get(local);
        if (prior && prior !== as) refuse(`import name ${local} differs in ${file}`);
        importNames.set(local, as);
      };
      if (c.name) {
        if (entry.def && entry.def !== c.name.text) refuse(`default import of ${spec} named two ways in ${file}`);
        entry.def = c.name.text;
        claim(c.name.text, `${key}#default`);
      }
      if (c.namedBindings && ts.isNamespaceImport(c.namedBindings)) {
        if (entry.ns && entry.ns !== c.namedBindings.name.text) refuse(`namespace import of ${spec} named two ways in ${file}`);
        entry.ns = c.namedBindings.name.text;
        claim(entry.ns, `${key}#ns`);
      } else if (c.namedBindings) {
        for (const e of c.namedBindings.elements) {
          const text = `${e.isTypeOnly ? 'type ' : ''}${e.propertyName ? `${e.propertyName.text} as ` : ''}${e.name.text}`;
          claim(e.name.text, `${key}#${e.propertyName?.text ?? e.name.text}`);
          entry.named.set(e.name.text, text);
        }
      }
      continue;
    }
    if (ts.isExpressionStatement(stmt) && ts.isCallExpression(stmt.expression)) {
      const e = stmt.expression;
      const callee = e.expression;
      if (ts.isPropertyAccessExpression(callee) && ts.isIdentifier(callee.expression) && callee.expression.text === 'jest') {
        const method = callee.name.text;
        if (method === 'mock' && ts.isStringLiteral(e.arguments[0])) {
          const spec = e.arguments[0].text;
          if (mocks.has(spec) && norm(mocks.get(spec)) !== norm(src)) refuse(`${spec} mocked two ways (${file})`);
          if (!mocks.has(spec)) {
            mocks.set(spec, src);
            mockOrder.push(spec);
          }
          continue;
        }
        refuse(`top-level jest.${method} in ${file}`);
      }
      let head = callee;
      while (ts.isCallExpression(head) || ts.isPropertyAccessExpression(head)) head = head.expression;
      const root = ts.isIdentifier(head) ? head.text : '';
      if (HOOKS.has(root)) {
        body.push(src);
        continue;
      }
      refuse(`top-level call ${src.slice(0, 40)} in ${file}`);
    }
    const names = declaredNames(stmt);
    if (names.length) {
      const key = norm(src);
      for (const n of names) {
        if (importNames.has(n)) refuse(`${n} declared and imported (${file})`);
        if (decls.has(n) && decls.get(n) !== key) refuse(`declaration ${n} differs in ${file}`);
      }
      if (!names.every((n) => decls.has(n))) {
        for (const n of names) decls.set(n, key);
        declOrder.push(src);
      }
      continue;
    }
    if (ts.isExportDeclaration(stmt) || ts.isExportAssignment(stmt)) refuse(`export in ${file}`);
    if (ts.isEmptyStatement(stmt)) continue;
    refuse(`top-level statement ${ts.SyntaxKind[stmt.kind]} in ${file}`);
  }
  if (/jest\.requireActual|__dirname/.test('')) refuse('unreachable');
  bodies.push({ stem, body });
}

const parts = [];
const importText = [...sideEffects].map((spec) => `import ${JSON.stringify(spec).replace(/^"|"$/g, "'")};`);
for (const { spec, typeOnly, def, ns, named } of imports.values()) {
  const bits = [];
  if (def) bits.push(def);
  if (ns) bits.push(`* as ${ns}`);
  if (named.size) bits.push(`{ ${[...named.values()].join(', ')} }`);
  importText.push(`import ${typeOnly ? 'type ' : ''}${bits.join(', ')} from '${spec}';`);
}
parts.push(importText.join('\n'));
if (mockOrder.length) parts.push(mockOrder.map((s) => mocks.get(s)).join('\n\n'));
if (declOrder.length) parts.push(declOrder.join('\n\n'));
for (const { stem, body } of bodies) {
  const whole = body.join('\n\n');
  const single = body.filter((b) => !/^\s*(\/\/|\/\*)/.test(b));
  if (single.length === 1 && /^(describe|vaultDescribe)\b/.test(single[0])) parts.push(whole);
  else parts.push(`describe(${JSON.stringify(stem)}, () => {\n${whole}\n});`);
}
writeFileSync(out, parts.filter(Boolean).join('\n\n') + '\n');
