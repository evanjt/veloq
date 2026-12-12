#!/usr/bin/env node
// Merge the test files of one unit into one file.
//
//   node measure/test-suite-census/mergeUnit.mjs [--isolate[=STEM,...]] [--verify]
//     [--jest-config FILE] OUT.test.tsx FILE FILE...
//
// Imports and `jest.mock` calls are hoisted and de-duplicated by text, and every file's remaining
// top-level calls (describe, it, hooks) go into one `describe` named for the file, so a hook stays
// inside its own cases. Relative module paths are rewritten for OUT's directory.
//
// What the files disagree on is kept apart rather than refused:
//   - a top-level name bound two ways (an import or a declaration) is renamed in the later file,
//     every reference with it, by the TypeScript language service;
//   - a module mocked two ways, or mocked in one file and not in another, is mocked once through
//     `src/__tests__/__shared__/moduleVariants.ts`: each file's factory is one variant, a file that
//     did not mock it gets the module as `config/jest.setup.js` leaves it, and each file's
//     `describe` selects its own variant in a `beforeAll`. Until one does, the first file's mock is
//     in force, so the imports the file makes as it loads see a mock.
// A vault file merged into a core file keeps its cases vault, inside a `vaultDescribe`; a core or
// DOM file does not go into a file of another project.
// A call or assignment a file makes as it loads runs in a `beforeAll` of its own block, or in the
// block itself when it calls a shared helper, which registers hooks; fake timers it installs are
// taken off, and spies its cases install are restored, in an `afterAll`.
// A read of a variant module as the file loads keeps the initial variant, and so does any module
// the file's imports load as they run, which sees the mocks of the first file. A block that reads
// a variant module as it loads (`variantCaptures.mjs`), and every block under `--isolate` (or
// the ones named, by file stem), is isolated: its imports are not hoisted. Its `beforeAll` selects
// its variants, calls `jest.resetModules()` and requires every module the file imported, so the
// block loads under its own mocks and one copy of React serves it. Type-only imports stay
// hoisted, and a declaration that names an import moves into the block. A load-time read left in
// a block that cannot be isolated is a refusal.
// An input's `__snapshots__` file is rewritten to the merged describe path and written beside
// OUT, so the merged run compares what the inputs compared.
// `--verify` runs OUT with the vault on and off and exits 1 unless one suite passed and the test
// total equals what the inputs run (at least their case titles, `titles.mjs`, which count a
// `.each` table once); `--jest-config` names the Jest config for those runs when OUT sits outside
// the repository's projects.
// Anything else that cannot be merged without changing what a test sees (a factory-less mock that
// differs, a top-level statement of an unknown shape, `__dirname` in a file that moves directory)
// is a refusal: the script prints why, writes nothing and exits 1.
import { readFileSync, writeFileSync, existsSync, mkdirSync, statSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { atLoad, variantCaptureFindings } from './variantCaptures.mjs';
import { caseTitles } from './titles.mjs';

const operands = [];
let isolateAll = false;
let isolateStems = new Set();
let verifyRun = false;
let jestConfig = null;
const argv = process.argv.slice(2);
for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  if (a === '--isolate') isolateAll = true;
  else if (a.startsWith('--isolate=')) isolateStems = new Set(a.slice(10).split(',').filter(Boolean));
  else if (a === '--verify') verifyRun = true;
  else if (a === '--jest-config') jestConfig = resolve(argv[++i] ?? '');
  else operands.push(a);
}
const [out, ...inputs] = operands;
if (!out || inputs.length < 2) {
  console.error(
    'usage: mergeUnit.mjs [--isolate[=STEM,...]] [--verify] [--jest-config FILE] OUT FILE FILE...'
  );
  process.exit(2);
}

const refuse = (why) => {
  console.error(`refused: ${why}`);
  process.exit(1);
};

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const OUT_DIR = dirname(resolve(out));
const VARIANTS = join(ROOT, 'src/__tests__/__shared__/moduleVariants');
const RESTORE = 'jest.restoreAllMocks();';
const HOOKS = new Set([
  'describe',
  'it',
  'test',
  'beforeEach',
  'afterEach',
  'beforeAll',
  'afterAll',
  'vaultIt',
  'vaultTest',
  'vaultDescribe',
]);
const MODULE_CALLS = new Set([
  'mock',
  'unmock',
  'doMock',
  'dontMock',
  'requireActual',
  'requireMock',
  'createMockFromModule',
  'setMock',
]);
const EXT = [
  '',
  '.ts',
  '.tsx',
  '.js',
  '.jsx',
  '.mjs',
  '.json',
  '/index.ts',
  '/index.tsx',
  '/index.js',
];

const norm = (t) => t.replace(/\s+/g, ' ').trim();
const quote = (s) => `'${s.replace(/\\/g, '\\\\').replace(/'/g, "\\'")}'`;
const kindOf = (file) => (/\.[jt]sx$/.test(file) ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
const parse = (file, text) =>
  ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, kindOf(file));
const pascal = (s) =>
  s
    .replace(/[^A-Za-z0-9]+(.)?/g, (_, c) => (c ? c.toUpperCase() : ''))
    .replace(/^./, (c) => c.toUpperCase());

function relativeSpec(fromDir, abs) {
  const r = relative(fromDir, abs).split('\\').join('/');
  return r.startsWith('.') ? r : `./${r}`;
}

// The module a specifier names, as Jest keys it: a file for a relative or `@/` path, the bare name otherwise.
function moduleKey(fromDir, spec) {
  if (spec === '@/theme') return spec;
  let base;
  if (spec.startsWith('@/')) base = join(ROOT, 'src', spec.slice(2));
  else if (spec.startsWith('.')) base = resolve(fromDir, spec);
  else return spec;
  for (const e of EXT) {
    const p = base + e;
    if (existsSync(p) && statSync(p).isFile()) return relative(ROOT, p);
  }
  return relative(ROOT, base);
}

// The string literals that name a module: import and export sources, `require`, `require.resolve`,
// `import()` and Jest's module calls.
function moduleLiterals(sf) {
  const found = [];
  const visit = (node) => {
    if (
      (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) &&
      node.moduleSpecifier &&
      ts.isStringLiteral(node.moduleSpecifier)
    ) {
      found.push(node.moduleSpecifier);
    } else if (
      ts.isImportTypeNode(node) &&
      ts.isLiteralTypeNode(node.argument) &&
      ts.isStringLiteral(node.argument.literal)
    ) {
      found.push(node.argument.literal);
    } else if (
      ts.isCallExpression(node) &&
      node.arguments.length &&
      ts.isStringLiteralLike(node.arguments[0])
    ) {
      const c = node.expression;
      const named =
        (ts.isIdentifier(c) && c.text === 'require') ||
        c.kind === ts.SyntaxKind.ImportKeyword ||
        (ts.isPropertyAccessExpression(c) &&
          ts.isIdentifier(c.expression) &&
          ((c.expression.text === 'jest' && MODULE_CALLS.has(c.name.text)) ||
            (c.expression.text === 'require' && c.name.text === 'resolve')));
      if (named) found.push(node.arguments[0]);
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return found;
}

function rewriteSpecs(file, text, toDir) {
  const fromDir = dirname(resolve(file));
  if (fromDir === toDir) return text;
  if (/\b__dirname\b|\b__filename\b|import\.meta/.test(text))
    refuse(`${file} reads its own directory and would move`);
  const edits = [];
  for (const lit of moduleLiterals(parse(file, text))) {
    if (!lit.text.startsWith('.')) continue;
    edits.push([lit.getStart(), lit.end, quote(relativeSpec(toDir, resolve(fromDir, lit.text)))]);
  }
  edits.sort((a, b) => b[0] - a[0]);
  for (const [s, e, t] of edits) text = text.slice(0, s) + t + text.slice(e);
  return text;
}

// One language service over the file being renamed, so a rename moves every reference, a
// shorthand property and an import specifier included.
function renameTopLevel(file, text, renames) {
  const name = file.replace(
    /\.[jt]sx?$/,
    kindOf(file) === ts.ScriptKind.TSX ? '.rename.tsx' : '.rename.ts'
  );
  let version = 0;
  let current = text;
  const options = {
    jsx: ts.JsxEmit.Preserve,
    allowJs: true,
    noLib: true,
    noResolve: true,
    types: [],
  };
  const service = ts.createLanguageService({
    getScriptFileNames: () => [name],
    getScriptVersion: () => String(version),
    getScriptSnapshot: (f) => (f === name ? ts.ScriptSnapshot.fromString(current) : undefined),
    getCurrentDirectory: () => ROOT,
    getCompilationSettings: () => options,
    getDefaultLibFileName: () => 'lib.d.ts',
    fileExists: (f) => f === name,
    readFile: (f) => (f === name ? current : undefined),
  });
  for (const [from, to] of renames) {
    const sf = service.getProgram().getSourceFile(name);
    const node = topLevelBinding(sf, from);
    if (!node) refuse(`cannot find the binding ${from} in ${file}`);
    const locations = service.findRenameLocations(name, node.getStart(), false, false, {
      providePrefixAndSuffixTextForRename: true,
    });
    if (!locations?.length) refuse(`cannot rename ${from} in ${file}`);
    const edits = locations
      .map((l) => [
        l.textSpan.start,
        l.textSpan.start + l.textSpan.length,
        `${l.prefixText ?? ''}${to}${l.suffixText ?? ''}`,
      ])
      .sort((a, b) => b[0] - a[0]);
    for (const [s, e, t] of edits) current = current.slice(0, s) + t + current.slice(e);
    version++;
  }
  return current;
}

function topLevelBinding(sf, wanted) {
  for (const stmt of sf.statements) {
    if (ts.isImportDeclaration(stmt) && stmt.importClause) {
      const c = stmt.importClause;
      if (c.name?.text === wanted) return c.name;
      if (
        c.namedBindings &&
        ts.isNamespaceImport(c.namedBindings) &&
        c.namedBindings.name.text === wanted
      )
        return c.namedBindings.name;
      if (c.namedBindings && ts.isNamedImports(c.namedBindings))
        for (const e of c.namedBindings.elements) if (e.name.text === wanted) return e.name;
    }
    for (const id of declaredIdentifiers(stmt)) if (id.text === wanted) return id;
  }
  return null;
}

function declaredIdentifiers(stmt) {
  const ids = [];
  const bind = (n) => {
    if (ts.isIdentifier(n)) ids.push(n);
    else if (ts.isObjectBindingPattern(n) || ts.isArrayBindingPattern(n))
      n.elements.forEach((e) => !ts.isOmittedExpression(e) && bind(e.name));
  };
  if (ts.isVariableStatement(stmt)) stmt.declarationList.declarations.forEach((d) => bind(d.name));
  else if (
    (ts.isFunctionDeclaration(stmt) || ts.isClassDeclaration(stmt) || ts.isEnumDeclaration(stmt)) &&
    stmt.name
  )
    ids.push(stmt.name);
  else if (ts.isInterfaceDeclaration(stmt) || ts.isTypeAliasDeclaration(stmt)) ids.push(stmt.name);
  return ids;
}

function importBindings(stmt, fromDir) {
  const c = stmt.importClause;
  if (!c) return [];
  // A type-only import and a value import of one export bind the same name.
  const key = moduleKey(fromDir, stmt.moduleSpecifier.text);
  const out = [];
  if (c.name) out.push([c.name.text, `${key}#default`]);
  if (c.namedBindings && ts.isNamespaceImport(c.namedBindings))
    out.push([c.namedBindings.name.text, `${key}#*`]);
  else if (c.namedBindings)
    for (const e of c.namedBindings.elements)
      out.push([e.name.text, `${key}#${e.propertyName?.text ?? e.name.text}`]);
  return out;
}

// A top-level `jest.mock` or `jest.unmock`: the module it names, the statement, and the factory a
// variant would take.
function mockCall(stmt, fromDir) {
  if (!ts.isExpressionStatement(stmt) || !ts.isCallExpression(stmt.expression)) return null;
  const e = stmt.expression;
  const c = e.expression;
  if (
    !ts.isPropertyAccessExpression(c) ||
    !ts.isIdentifier(c.expression) ||
    c.expression.text !== 'jest'
  )
    return null;
  if (c.name.text !== 'mock' && c.name.text !== 'unmock') return null;
  if (!e.arguments.length || !ts.isStringLiteralLike(e.arguments[0])) return null;
  const spec = e.arguments[0].text;
  let factory = null;
  if (c.name.text === 'unmock') factory = `() => jest.requireActual(${quote(spec)})`;
  else if (e.arguments.length === 2) factory = e.arguments[1].getText();
  return {
    key: moduleKey(fromDir, spec),
    spec,
    text: stmt.getText(),
    factory,
    nested: nestedVariants(e.arguments[1]),
  };
}

// A mock that is already a variant list, from an earlier merge: its key, factories and initial.
function nestedVariants(factory) {
  if (!factory || !ts.isArrowFunction(factory)) return null;
  let body = factory.body;
  while (ts.isParenthesizedExpression(body)) body = body.expression;
  if (
    !ts.isCallExpression(body) ||
    !ts.isPropertyAccessExpression(body.expression) ||
    body.expression.name.text !== 'variants'
  )
    return null;
  const [key, list, initial] = body.arguments;
  if (!key || !ts.isStringLiteralLike(key) || !list || !ts.isArrayLiteralExpression(list))
    return null;
  return {
    key: key.text,
    factories: list.elements.map((el) => el.getText()),
    initial: initial ? Number(initial.getText()) : 0,
  };
}

// What a module is when a file does not mock it: the mock the setup file or a file it requires
// registers (a factory brings the top-level helpers it names), or the module itself.
const setupDefaults = (() => {
  const map = new Map();
  for (const file of ['jest.setup.js', 'jest.nativeMocks.js', 'jest.sharedMocks.js']) {
    const setup = join(ROOT, 'config', file);
    const text = rewriteSpecs(setup, readFileSync(setup, 'utf8'), OUT_DIR);
    const sf = parse(setup, text);
    const helpers = new Map();
    for (const stmt of sf.statements)
      if (!mockCall(stmt, OUT_DIR))
        for (const id of declaredIdentifiers(stmt)) helpers.set(id.text, stmt);
    for (const stmt of sf.statements) {
      const m = mockCall(stmt, OUT_DIR);
      if (!m) continue;
      if (!m.factory) {
        map.set(m.key, m.factory);
        continue;
      }
      // The helpers the factory names, and those they name in turn.
      const wanted = new Set();
      const visit = (node) => {
        for (const name of identifierUse(node).value) {
          const helper = helpers.get(name);
          if (!helper || wanted.has(helper)) continue;
          wanted.add(helper);
          visit(helper);
        }
      };
      visit(parse(setup, `(${m.factory})`));
      const inline = sf.statements.filter((st) => wanted.has(st)).map((st) => st.getText());
      map.set(
        m.key,
        inline.length ? `() => {\n${inline.join('\n')}\nreturn (${m.factory})();\n}` : m.factory
      );
    }
  }
  return map;
})();

const { toolingDirectories, toolingSuites, namesToolingDirectory } = createRequire(import.meta.url)(
  join(ROOT, 'config/jest.tooling.js')
);
const inApp = (file) => {
  const path = relative(ROOT, resolve(file));
  return !toolingSuites.includes(path) && !toolingDirectories.some((dir) => path.startsWith(dir));
};
const projectOf = (file) =>
  /\.vault\.test\./.test(file) ? 'vault' : /\.dom\.test\./.test(file) ? 'dom' : 'core';
for (const file of inputs) {
  const from = projectOf(file);
  const to = projectOf(out);
  if (from !== to && !(from === 'vault' && to === 'core'))
    refuse(`${file} is a ${from} suite and ${out} a ${to} one`);
  // The app project holds no suite that names a tooling path (`config/jest.tooling.js`), so a
  // vault file that does stays where it is.
  const uncommented = readFileSync(file, 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^\s*\/\/.*$/gm, '');
  if (to === 'core' && inApp(out) && namesToolingDirectory(uncommented))
    refuse(`${file} names a tooling path, which no suite in the app project may`);
}

const importNames = new Map(); // local name -> what it binds
const decls = new Map(); // declared name -> text
const files = [];
const HARNESS_KEY = moduleKey(OUT_DIR, relativeSpec(OUT_DIR, VARIANTS));

// What a statement names: every identifier, those read as a value, and those a value read
// evaluates as the file loads. A name only a type position uses is not a value read.
function identifierUse(node) {
  const all = new Set();
  const value = new Set();
  const load = new Set();
  const inType = (n) => {
    for (let p = n.parent; p && !ts.isStatement(p) && !ts.isSourceFile(p); p = p.parent)
      if (ts.isTypeNode(p) && !ts.isExpressionWithTypeArguments(p)) return true;
    return false;
  };
  const isLabel = (n) => {
    const p = n.parent;
    return (
      ((ts.isPropertyAccessExpression(p) ||
        ts.isPropertyAssignment(p) ||
        ts.isPropertySignature(p) ||
        ts.isJsxAttribute(p)) &&
        p.name === n) ||
      (ts.isBindingElement(p) && p.propertyName === n) ||
      (ts.isQualifiedName(p) && p.right === n)
    );
  };
  (function visit(n) {
    if (ts.isIdentifier(n) && !isLabel(n)) {
      all.add(n.text);
      if (!inType(n)) {
        value.add(n.text);
        if (atLoad(n)) load.add(n.text);
      }
    }
    ts.forEachChild(n, visit);
  })(node);
  return { all, value, load };
}
const union = (sets) => new Set(sets.flatMap((set) => [...set]));

for (const file of inputs) {
  let text = rewriteSpecs(file, readFileSync(file, 'utf8'), OUT_DIR);
  const stem = basename(file).replace(/\.(vault\.|dom\.)?test\.[jt]sx?$/, '');
  const taken = new Set([...importNames.keys(), ...decls.keys()]);

  // Rename every top-level name this file binds differently from the files before it, then look
  // again: a declaration that read a renamed name now reads differently itself.
  for (let round = 0; ; round++) {
    if (round > 20) refuse(`renames in ${file} do not settle`);
    const sf = parse(file, text);
    const renames = new Map();
    const pick = (name) => {
      let candidate = `${name}${pascal(stem)}`;
      for (let n = 2; taken.has(candidate) || text.includes(candidate); n++)
        candidate = `${name}${pascal(stem)}${n}`;
      taken.add(candidate);
      return candidate;
    };
    for (const stmt of sf.statements) {
      if (ts.isImportDeclaration(stmt)) {
        for (const [local, binds] of importBindings(stmt, OUT_DIR)) {
          if ((importNames.has(local) && importNames.get(local) !== binds) || decls.has(local))
            renames.set(local, renames.get(local) ?? pick(local));
        }
        continue;
      }
      const ids = declaredIdentifiers(stmt);
      if (!ids.length) continue;
      const key = norm(stmt.getText());
      for (const id of ids) {
        if (importNames.has(id.text) || (decls.has(id.text) && decls.get(id.text) !== key))
          renames.set(id.text, renames.get(id.text) ?? pick(id.text));
      }
    }
    if (!renames.size) break;
    text = renameTopLevel(file, text, renames);
  }

  const harnessImport =
    /^import \{ (?:settleVariants, )?useVariant \} from '[^']*__shared__\/moduleVariants';$/m;
  if (/\buseVariant\b/.test(text.replace(harnessImport, '')) && !harnessImport.test(text))
    refuse(`${file} already names useVariant`);
  const sf = parse(file, text);
  const body = [];
  const setup = [];
  const teardown = [];
  const mocks = new Map();
  const fileImports = new Map();
  const fileEffects = [];
  const own = [];
  const bodyUse = [];
  let first = true;
  for (const stmt of sf.statements) {
    const leading = text.slice(stmt.getFullStart(), stmt.getStart());
    const src = text.slice(stmt.getStart(), stmt.end);
    if (first && /^\s*\/\*[\s\S]*\*\/|^\s*\/\/[^\n]*/.test(leading)) body.push(leading.trim());
    else if (leading.trim() && !ts.isImportDeclaration(stmt)) body.push(leading.trim());
    first = false;
    if (ts.isImportDeclaration(stmt)) {
      const spec = stmt.moduleSpecifier.text;
      const c = stmt.importClause;
      if (!c) {
        if (!fileEffects.includes(spec)) fileEffects.push(spec);
        continue;
      }
      const typeOnly = c.isTypeOnly;
      const key = `${typeOnly ? 'type ' : ''}${moduleKey(OUT_DIR, spec)}`;
      const entry = fileImports.get(key) ?? { spec, typeOnly, def: null, ns: null, named: new Map() };
      fileImports.set(key, entry);
      for (const [local, binds] of importBindings(stmt, OUT_DIR)) importNames.set(local, binds);
      if (c.name) {
        if (entry.def && entry.def !== c.name.text)
          refuse(`default import of ${spec} named two ways in ${file}`);
        entry.def = c.name.text;
      }
      if (c.namedBindings && ts.isNamespaceImport(c.namedBindings)) {
        if (entry.ns && entry.ns !== c.namedBindings.name.text)
          refuse(`namespace import of ${spec} named two ways in ${file}`);
        entry.ns = c.namedBindings.name.text;
      } else if (c.namedBindings) {
        for (const e of c.namedBindings.elements) {
          entry.named.set(e.name.text, {
            text: `${e.isTypeOnly ? 'type ' : ''}${e.propertyName ? `${e.propertyName.text} as ` : ''}${e.name.text}`,
            imported: e.propertyName?.text ?? e.name.text,
            isType: e.isTypeOnly,
          });
        }
      }
      continue;
    }
    const mock = mockCall(stmt, OUT_DIR);
    if (mock) {
      if (mocks.has(mock.key)) refuse(`${mock.spec} mocked twice in ${file}`);
      mocks.set(mock.key, mock);
      continue;
    }
    if (ts.isExpressionStatement(stmt) && ts.isCallExpression(stmt.expression)) {
      const callee = stmt.expression.expression;
      if (
        ts.isPropertyAccessExpression(callee) &&
        ts.isIdentifier(callee.expression) &&
        callee.expression.text === 'jest'
      ) {
        // Fake timers a file installs as it loads are its own: on for its cases, off after them.
        if (callee.name.text !== 'useFakeTimers')
          refuse(`top-level jest.${callee.name.text} in ${file}`);
        setup.push(src);
        teardown.push('jest.useRealTimers();');
        continue;
      }
      let head = callee;
      while (ts.isCallExpression(head) || ts.isPropertyAccessExpression(head))
        head = head.expression;
      // A file merged before settles its stand-ins once, at the top; the merged file does the same.
      if (norm(src) === 'afterAll(settleVariants);') continue;
      if (ts.isIdentifier(head) && HOOKS.has(head.text)) {
        body.push(src);
        bodyUse.push(identifierUse(stmt));
        continue;
      }
      // A shared helper called as the file loads registers hooks of its own, so it is called in the
      // file's block, where its hooks cover that file's cases.
      if (ts.isIdentifier(head) && importNames.get(head.text)?.includes('__shared__/')) {
        body.push(src);
        bodyUse.push(identifierUse(stmt));
        continue;
      }
      // Any other call the file makes as it loads (a stand-in installed, a list filled) runs before
      // its own cases rather than before every file's.
      setup.push(src);
      bodyUse.push({ ...identifierUse(stmt), load: new Set() });
      continue;
    }
    if (ts.isExpressionStatement(stmt) && ts.isBinaryExpression(stmt.expression)) {
      setup.push(src);
      bodyUse.push({ ...identifierUse(stmt), load: new Set() });
      continue;
    }
    const ids = declaredIdentifiers(stmt);
    if (ids.length) {
      const key = norm(src);
      for (const id of ids) if (!decls.has(id.text)) decls.set(id.text, key);
      own.push({
        src,
        key,
        names: ids.map((id) => id.text),
        isType: ts.isInterfaceDeclaration(stmt) || ts.isTypeAliasDeclaration(stmt),
        use: identifierUse(stmt),
      });
      continue;
    }
    if (ts.isExportDeclaration(stmt) || ts.isExportAssignment(stmt)) refuse(`export in ${file}`);
    if (ts.isEmptyStatement(stmt)) continue;
    refuse(`top-level statement ${ts.SyntaxKind[stmt.kind]} in ${file}`);
  }
  files.push({
    file,
    stem,
    body,
    mocks,
    renumber: [],
    setup,
    teardown,
    imports: fileImports,
    effects: fileEffects,
    own,
    bodyUse,
    mentioned: union([...own, ...bodyUse].map((d) => (d.use ?? d).value)),
  });
}

// Every module some file mocks: one statement when every file mocks it the same way, else one
// variant per distinct factory.
const mockText = [];
const selections = files.map(() => []);
const moduleOrder = [];
for (const f of files)
  for (const key of f.mocks.keys()) if (!moduleOrder.includes(key)) moduleOrder.push(key);
for (const key of moduleOrder) {
  const present = files.map((f) => f.mocks.get(key));
  const first = present.find(Boolean);
  if (present.every((m) => m && norm(m.text) === norm(first.text))) {
    mockText.push(first.text);
    continue;
  }
  const factories = [];
  let initial = -1;
  const indexOf = (factory) => {
    const index = factories.findIndex((t) => norm(t) === norm(factory));
    return index < 0 ? factories.push(factory) - 1 : index;
  };
  present.forEach((m, i) => {
    if (m && !m.factory)
      refuse(`${m.spec} mocked without a factory in ${files[i].file}, and another way elsewhere`);
    if (m?.nested) {
      // A file merged before brings its own variants: they join this list, and its own describes
      // select them by their new numbers.
      const map = m.nested.factories.map(indexOf);
      if (initial < 0) initial = map[m.nested.initial];
      files[i].renumber.push({ from: m.nested.key, to: first.spec, map });
      selections[i].push(`useVariant(${quote(first.spec)}, ${map[m.nested.initial]});`);
      return;
    }
    const factory = m
      ? m.factory
      : (setupDefaults.get(key) ?? `() => jest.requireActual(${quote(first.spec)})`);
    const index = indexOf(factory);
    if (m && initial < 0) initial = index;
    selections[i].push(`useVariant(${quote(first.spec)}, ${index});`);
  });
  const harness = quote(relativeSpec(OUT_DIR, VARIANTS));
  // The imports a file makes as it loads see the first mock rather than the unmocked module, which
  // may not load under Jest at all.
  const start = initial > 0 ? `, ${initial}` : '';
  mockText.push(
    `jest.mock(${quote(first.spec)}, () =>\n  require(${harness}).variants(${quote(first.spec)}, [\n${factories.map((t) => `    ${t},`).join('\n')}\n  ]${start})\n);`
  );
}

// The part of an isolated file's imports that stays at the top (the types), and the module
// bindings its `beforeAll` requires. A name no value read uses is a type however it was imported.
function splitImports(f) {
  const hoisted = [];
  const modules = [];
  for (const [key, entry] of f.imports) {
    if (entry.typeOnly || key === HARNESS_KEY) {
      hoisted.push([key, entry]);
      continue;
    }
    const empty = (typeOnly) => ({ spec: entry.spec, typeOnly, def: null, ns: null, named: new Map() });
    const types = empty(true);
    const values = empty(false);
    const side = (local) => (f.mentioned.has(local) ? values : types);
    if (entry.def) side(entry.def).def = entry.def;
    if (entry.ns) side(entry.ns).ns = entry.ns;
    for (const [local, element] of entry.named)
      (element.isType ? types : side(local)).named.set(local, element);
    if (types.def || types.ns || types.named.size) hoisted.push([`type ${key}`, types]);
    if (values.def || values.ns || values.named.size) modules.push(values);
  }
  return { hoisted, modules };
}

function assemble(isolated) {
  const imports = new Map();
  const effects = new Set();
  const add = (key, entry) => {
    const into = imports.get(key) ?? {
      spec: entry.spec,
      typeOnly: entry.typeOnly,
      def: null,
      ns: null,
      named: new Map(),
    };
    imports.set(key, into);
    if (entry.def) into.def = entry.def;
    if (entry.ns) into.ns = entry.ns;
    for (const [local, element] of entry.named) into.named.set(local, element);
  };
  const plans = files.map((f, i) => {
    if (!isolated.has(i)) {
      for (const [key, entry] of f.imports) add(key, entry);
      for (const spec of f.effects) effects.add(spec);
      return null;
    }
    const { hoisted, modules } = splitImports(f);
    for (const [key, entry] of hoisted) add(key, entry);
    const imported = new Set();
    for (const m of modules) {
      if (m.def) imported.add(m.def);
      if (m.ns) imported.add(m.ns);
      for (const local of m.named.keys()) imported.add(local);
    }
    // A declaration that names an import moves into the block with it, and so does one that names
    // such a declaration.
    const names = new Set(imported);
    const moved = [];
    for (let again = true; again; ) {
      again = false;
      for (const d of f.own) {
        if (moved.includes(d) || ![...d.use.all].some((n) => names.has(n))) continue;
        moved.push(d);
        for (const n of d.names) names.add(n);
        again = true;
      }
    }
    const factoryNames = union(
      files.flatMap((g) =>
        [...g.mocks.values()].map((mock) =>
          mock.factory ? identifierUse(parse('factory.ts', `(${mock.factory})`)).value : new Set()
        )
      )
    );
    for (const d of moved)
      for (const n of d.names)
        if (factoryNames.has(n))
          refuse(`${f.file} declares ${n}, which a mock factory reads and a block cannot supply`);
    // A name read as the file loads, in a describe body or a declaration's initialiser, needs its
    // module before the cases are collected, so the block loads its imports as it is collected.
    const early =
      f.bodyUse.some((u) => [...u.load].some((n) => imported.has(n))) ||
      moved.some((d) => !d.isType && [...d.use.load].some((n) => imported.has(n)));
    return { modules, moved, effects: f.effects, early };
  });

  // A type-only import of names from a module the file also imports values from joins that import.
  for (const [key, entry] of imports) {
    const values = imports.get(key.replace(/^type /, ''));
    if (!entry.typeOnly || !values || entry.def || entry.ns) continue;
    for (const [local, element] of entry.named)
      values.named.set(local, { ...element, text: `type ${element.text}` });
    imports.delete(key);
  }

  const parts = [];
  const importText = [...effects].map((spec) => `import ${quote(spec)};`);
  for (const { spec, typeOnly, def, ns, named } of imports.values()) {
    const from = `from ${quote(spec)};`;
    const type = typeOnly ? 'type ' : '';
    const texts = [...named.values()].map((e) => (typeOnly ? e.text.replace(/^type /, '') : e.text));
    // A namespace import cannot share a statement with named ones.
    if (ns && named.size) importText.push(`import ${type}* as ${ns} ${from}`);
    const bits = [];
    if (def) bits.push(def);
    if (ns && !named.size) bits.push(`* as ${ns}`);
    if (named.size) bits.push(`{ ${texts.join(', ')} }`);
    if (bits.length) importText.push(`import ${type}${bits.join(', ')} ${from}`);
  }
  const haveUseVariant = [...imports.entries()].some(
    ([k, e]) => k === HARNESS_KEY && e.named.has('useVariant')
  );
  if (selections.some((s) => s.length) && !haveUseVariant)
    importText.push(
      `import { settleVariants, useVariant } from ${quote(relativeSpec(OUT_DIR, VARIANTS))};`
    );
  parts.push(importText.join('\n'));
  if (mockText.length) parts.push(mockText.join('\n\n'));
  const hoistedDecls = new Set();
  const declOrder = [];
  files.forEach((f, i) => {
    const away = plans[i]?.moved ?? [];
    for (const d of f.own)
      if (!away.includes(d) && !hoistedDecls.has(d.key)) {
        hoistedDecls.add(d.key);
        declOrder.push(d.src);
      }
  });
  if (declOrder.length) parts.push(declOrder.join('\n\n'));
  if (plans.some(Boolean))
    parts.push(
      [
        'function interopDefault<T>(loaded: unknown): T {',
        '  const module = loaded as { __esModule?: boolean; default?: unknown } | null;',
        '  return (module?.__esModule ? module.default : loaded) as T;',
        '}',
        '',
        'function interopNamespace<T>(loaded: unknown): T {',
        '  const module = loaded as { __esModule?: boolean } | null;',
        '  return (module?.__esModule ? loaded : { ...(module ?? {}), default: loaded }) as T;',
        '}',
      ].join('\n')
    );
  // After the last case, a timer a suite left running reads the variant read last, which was built.
  if (selections.some((s) => s.length)) parts.push('afterAll(settleVariants);');
  const wrapped = [];
  files.forEach(({ file, stem, body, renumber, setup, teardown }, i) => {
    let whole = body.join('\n\n');
    for (const { from, to, map } of renumber) {
      const call = new RegExp(
        `useVariant\\(\\s*(['"])${from.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\1,\\s*(\\d+),?\\s*\\)`,
        'g'
      );
      whole = whole.replace(call, (_, _q, n) => `useVariant(${quote(to)}, ${map[Number(n)]})`);
    }
    const teardownHere = [...teardown];
    // A spy a file installs and leaves in place would outlive its file in the merged one, where the
    // next file's `jest.spyOn` of the same method returns it, calls and all.
    if (/\bjest\.(spyOn|replaceProperty)\(/.test(whole) && !teardownHere.includes(RESTORE))
      teardownHere.push(RESTORE);
    const plan = plans[i];
    let before = [...selections[i], ...setup];
    let moved = '';
    const lets = [];
    if (plan) {
      const loads = [];
      // A named import is a live binding: a module may reassign the export a case reads later. The
      // block keeps the module and reads each name through it.
      const through = new Map();
      const header = [];
      plan.modules.forEach((m, n) => {
        const holder = `loaded${n}`;
        const spec = quote(m.spec);
        lets.push(`let ${holder}${plan.early ? '!' : ''}: typeof import(${spec});`);
        loads.push(`${holder} = require(${spec}) as typeof import(${spec});`);
        const bind = (name, type, value) => {
          lets.push(`let ${name}${plan.early ? '!' : ''}: ${type};`);
          loads.push(`${name} = ${value};`);
        };
        if (m.def)
          bind(m.def, `typeof import(${spec}).default`, `interopDefault<typeof import(${spec}).default>(${holder})`);
        if (m.ns) bind(m.ns, `typeof import(${spec})`, `interopNamespace<typeof import(${spec})>(${holder})`);
        for (const [local, element] of m.named) {
          through.set(local, `${holder}.${element.imported}`);
          header.push(`import { ${element.imported} as ${local} } from ${spec};`);
        }
      });
      const decls = plan.moved.map((d) => d.src);
      let cases = whole;
      let setupHere = setup;
      let declsHere = decls;
      if (through.size) {
        const marker = (k) => `\n/*@@piece${k}*/\n`;
        const pieces = [...decls, whole, ...setup];
        const renamed = renameTopLevel(
          file,
          `${header.join('\n')}${pieces.map((piece, k) => `${marker(k)}${piece}`).join('')}`,
          through
        );
        const split = renamed.split(/\n\/\*@@piece\d+\*\/\n/).slice(1);
        declsHere = split.slice(0, decls.length);
        cases = split[decls.length];
        setupHere = split.slice(decls.length + 1);
      }
      // A variant builds on its first read, in the registry then current: building each after the
      // imports keeps its copy of React with this block's.
      const build = selections[i]
        .map((line) => /^useVariant\((.*), \d+\);$/.exec(line)?.[1])
        .filter(Boolean)
        .map((spec) => `Reflect.get(require(${spec}), 'default');`);
      const requires = [
        ...selections[i],
        'jest.resetModules();',
        ...plan.effects.map((spec) => `require(${quote(spec)});`),
        ...loads,
        ...(plan.early ? build : []),
      ];
      whole = cases;
      if (plan.early) {
        // A name read as the cases are collected is bound by then, from a registry of its own that
        // the `beforeAll` replaces, so the cases run on one registry.
        const load = `loadImports${pascal(stem)}`;
        // The testing library registers a hook as it loads, which the second load, inside a
        // `beforeAll`, may not do: it skips its own and the block cleans up through the new copy.
        const library = plan.modules.findIndex((m) => m.spec === '@testing-library/react-native');
        const guarded =
          library < 0
            ? requires
            : [
                'const skipCleanup = process.env.RNTL_SKIP_AUTO_CLEANUP;',
                "if (again) process.env.RNTL_SKIP_AUTO_CLEANUP = 'true';",
                'try {',
                ...requires,
                '} finally {',
                '  if (skipCleanup === undefined) delete process.env.RNTL_SKIP_AUTO_CLEANUP;',
                '  else process.env.RNTL_SKIP_AUTO_CLEANUP = skipCleanup;',
                '}',
              ];
        moved = [
          ...lets,
          `function ${load}(${library < 0 ? '' : 'again: boolean'}) {\n${guarded.join('\n')}\n}`,
          `${load}(${library < 0 ? '' : 'false'});`,
          ...(library < 0
            ? []
            : [`afterEach(async () => {\n  await loaded${library}.cleanupAsync();\n});`]),
          ...declsHere,
        ].join('\n') + '\n\n';
        before = [`${load}(${library < 0 ? '' : 'true'});`, ...setupHere];
      } else {
        moved = [...lets, ...declsHere].join('\n') + '\n\n';
        before = [...requires, ...setupHere];
      }
    }
    const select =
      (before.length ? `beforeAll(() => {\n${before.join('\n')}\n});\n\n` : '') +
      (teardownHere.length ? `afterAll(() => {\n${teardownHere.join('\n')}\n});\n\n` : '');
    const single = body.filter((b) => !/^\s*(\/\/|\/\*)/.test(b));
    // A vault file's cases stay vault in a core file: its block runs only when the vault does.
    const block = projectOf(file) === projectOf(out) ? 'describe' : 'vaultDescribe';
    if (
      block === 'describe' &&
      !select &&
      !moved &&
      single.length === 1 &&
      /^(describe|vaultDescribe)\b/.test(single[0])
    ) {
      parts.push(whole);
      wrapped.push(false);
    } else {
      parts.push(`${block}(${quote(stem)}, () => {\n${moved}${select}${whole}\n});`);
      wrapped.push(true);
    }
  });
  return { merged: parts.filter(Boolean).join('\n\n') + '\n', wrapped };
}

// Blocks that read a variant module as they load are isolated, and the merge is made again.
const isolated = new Set(
  files.flatMap((f, i) => (isolateAll || isolateStems.has(f.stem) ? [i] : []))
);
let result;
let findings;
for (;;) {
  result = assemble(isolated);
  // A `.ts` file's angle-bracket assertion or generic arrow does not parse as TSX.
  const broken = parse(out, result.merged).parseDiagnostics;
  if (broken.length)
    refuse(
      `the merged file does not parse: ${ts.flattenDiagnosticMessageText(broken[0].messageText, ' ')}`
    );
  findings = variantCaptureFindings(out, result.merged);
  const blocks = findings.map((x) => x.block).filter((b) => b >= 0 && !isolated.has(b));
  if (!blocks.length || findings.length === 0) break;
  for (const b of blocks) isolated.add(b);
}
// A read at load time sees the initial variant only, and a block that selects another variant
// then asserts against the wrong mocks: none may be left.
if (findings.length)
  refuse(
    `a read of a variant module as the file loads is left in a block that cannot be isolated:\n${findings.map((x) => `  ${x.message}`).join('\n')}`
  );
const { merged, wrapped } = result;
writeFileSync(out, merged);
if (isolated.size)
  console.error(`isolated: ${[...isolated].map((i) => files[i].stem).join(', ')}`);

// An input's snapshot keys name its describe path, which a wrapping block extends.
let snapshotHeader = '';
const snapshotPath = (file) => join(dirname(resolve(file)), '__snapshots__', `${basename(file)}.snap`);
const merging = new Map();
files.forEach((f, i) => {
  const path = snapshotPath(f.file);
  if (!existsSync(path)) return;
  const stored = {};
  const text = readFileSync(path, 'utf8');
  snapshotHeader ||= /^\/\/ Jest Snapshot v1.*$/m.exec(text)?.[0] ?? '';
  new Function('exports', text)(stored);
  for (const [key, value] of Object.entries(stored)) {
    const renamed = wrapped[i] ? `${f.stem} ${key}` : key;
    if (merging.has(renamed)) refuse(`snapshot ${renamed} is kept by two of the files`);
    merging.set(renamed, value);
  }
});
if (merging.size) {
  const printed = (text) => text.replace(/`|\\|\$\{/g, '\\$&');
  const snapshots = [...merging.keys()]
    .sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
    .map((key) => `exports[\`${printed(key)}\`] = \`${printed(merging.get(key))}\`;`);
  const target = snapshotPath(out);
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, `${snapshotHeader}\n\n${snapshots.join('\n\n')}\n`);
}

if (verifyRun) {
  const project = !inApp(out)
    ? 'tooling'
    : { vault: 'vault', dom: 'dom', core: 'app' }[projectOf(out)];
  const jest = (paths, vault) => {
    const run = spawnSync(
      process.execPath,
      [
        join(ROOT, 'node_modules/jest/bin/jest.js'),
        '--config',
        jestConfig ?? join(ROOT, 'config/jest.config.js'),
        '--ci',
        '--runTestsByPath',
        ...paths,
        ...(jestConfig ? [] : ['--selectProjects', project]),
      ],
      {
        cwd: ROOT,
        encoding: 'utf8',
        maxBuffer: 256 * 1024 * 1024,
        env: { ...process.env, VELOQ_VAULT: vault, FORCE_COLOR: '0', NO_COLOR: '1' },
      }
    );
    const text = `${run.stdout}${run.stderr}`;
    const suites = /^Test Suites:\s*(.*)$/m.exec(text)?.[1] ?? 'no Test Suites line';
    const tests = /^Tests:\s*(.*)$/m.exec(text)?.[1] ?? 'no Tests line';
    return { text, suites, tests, total: Number(/(\d+) total/.exec(tests)?.[1] ?? NaN), status: run.status };
  };
  // A `.each` table counts once in the titles and once per row in a run, so the inputs' own run
  // is the count the merged one must reach, and their titles the least it may.
  const titles = inputs.reduce(
    (total, file) => total + caseTitles(readFileSync(file, 'utf8')).length,
    0
  );
  let failed = false;
  for (const vault of ['1', '0']) {
    const expected = jest(inputs.map((file) => resolve(file)), vault).total;
    const merged = jest([resolve(out)], vault);
    const ok =
      merged.suites === '1 passed, 1 total' &&
      merged.status === 0 &&
      merged.total === expected &&
      merged.total >= titles;
    console.error(
      `verify, vault ${vault === '1' ? 'on' : 'off'}: ${ok ? 'ok' : 'FAILED'}: Test Suites: ${merged.suites}; Tests: ${merged.tests}; the inputs run ${expected} tests and have ${titles} case titles`
    );
    if (!ok) {
      failed = true;
      console.error(merged.text.split('\n').slice(0, 60).join('\n'));
    }
  }
  if (failed) {
    if (!isolated.size)
      console.error('verify failed: a block whose imports load under another file\'s mock needs --isolate');
    process.exit(1);
  }
}
