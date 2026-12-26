// Refuse an export, a barrel line or a star line that nothing reaches.
//
// A name is reached when an import, a require(), a dynamic import() or an import type
// names it, and a test's import counts like any other. A namespace import, or a variable
// that holds a whole module, reaches only the names its references read (`ns.name`); any
// other use of it reaches every name in the module.
// A re-export line is reached when a name it forwards is reached through it, so a
// barrel line that no importer goes through is named, and so is the export it
// forwards to when that export is reached only by way of the line. A star
// re-export is reached when a name it could forward is reached through it.
//
// Reachability is by file and name, resolved through the module graph, so a name
// shared by two modules is judged separately for each. A test's own exports are
// not judged: a test is a consumer.
//
// Only the modules the app builds are judged: src/ and modules/*/src/, not the
// generated bindings, not src/app/ (Expo Router reads route exports by convention),
// and not test or mock directories. Consumers are every tracked TypeScript or
// JavaScript file in the graph.
//
// An export that must stay without a reader goes in ALLOWLIST with its reason, as
// `path#name`. An entry whose export is gone or reached fails the run, so no
// exemption outlives its reason.

import ts from 'typescript';

import { refuseEmptyListing } from '../indexedSources.mjs';
import { platformTwins, resolveSpecifier } from './resolve.mjs';

export const name = 'lint:unused-exports';
export const label = 'Unused exports';
export const catches =
  'an export, barrel line or star re-export that no import reaches, left behind after its only importer went, and reads the whole tree';

const WILDCARD = '*';

// Deliberate exceptions. Each entry needs a reason, and the rule stays as it is.
const ALLOWLIST = new Map([
  [
    'modules/veloqrs/src/NativeVeloqrs.ts#Spec',
    'React Native codegen reads the exported Spec interface',
  ],
  [
    'src/features/routes/screens/DetailCardStack.tsx#DETAIL_CARDS',
    'no reader in the tree; kept until the owner decides whether the detail card registry stays',
  ],
]);

const CODE = /\.(?:ts|tsx|js|jsx|mjs|cjs)$/;

const isFlaggable = (path) =>
  (path.startsWith('src/') || /^modules\/[^/]+\/src\//.test(path)) &&
  !/(^|\/)(__tests__|__mocks__|generated)\//.test(path) &&
  !path.startsWith('src/app/') &&
  !/\.(?:test|spec)\.tsx?$/.test(path);

const hasModifier = (node, kind) => node.modifiers?.some((m) => m.kind === kind) ?? false;
const lineOf = (sf, node) => sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;

function bindingNames(nameNode, out) {
  if (ts.isIdentifier(nameNode)) out.push(nameNode.text);
  else
    for (const el of nameNode.elements) if (!ts.isOmittedExpression(el)) bindingNames(el.name, out);
  return out;
}

// Per file: `exports` maps an exported name to one entry, `stars` lists the
// `export * from` lines. An entry is a declaration (`decl`) or a forward to
// another file's name (`forward`), which covers a re-export line, a local
// `export { x }` of an import, and `export * as ns from`.
function modelOf(path, sf, resolve) {
  const exports = new Map();
  const stars = [];
  const bindings = new Map();

  for (const stmt of sf.statements) {
    if (!ts.isImportDeclaration(stmt) || !ts.isStringLiteral(stmt.moduleSpecifier)) continue;
    const target = resolve(stmt.moduleSpecifier.text, path);
    if (!target || !stmt.importClause) continue;
    if (stmt.importClause.name)
      bindings.set(stmt.importClause.name.text, { target, importedName: 'default' });
    const named = stmt.importClause.namedBindings;
    if (named && ts.isNamespaceImport(named))
      bindings.set(named.name.text, { target, importedName: WILDCARD });
    else if (named)
      for (const el of named.elements)
        bindings.set(el.name.text, { target, importedName: (el.propertyName ?? el.name).text });
  }

  for (const stmt of sf.statements) {
    const line = lineOf(sf, stmt);
    if (ts.isExportAssignment(stmt) && !stmt.isExportEquals) {
      exports.set('default', { kind: 'decl', line });
    } else if (
      (ts.isVariableStatement(stmt) ||
        ts.isFunctionDeclaration(stmt) ||
        ts.isClassDeclaration(stmt) ||
        ts.isInterfaceDeclaration(stmt) ||
        ts.isTypeAliasDeclaration(stmt) ||
        ts.isEnumDeclaration(stmt) ||
        ts.isModuleDeclaration(stmt)) &&
      hasModifier(stmt, ts.SyntaxKind.ExportKeyword)
    ) {
      if (hasModifier(stmt, ts.SyntaxKind.DefaultKeyword)) {
        exports.set('default', { kind: 'decl', line });
      } else if (ts.isVariableStatement(stmt)) {
        for (const decl of stmt.declarationList.declarations)
          for (const declared of bindingNames(decl.name, []))
            exports.set(declared, { kind: 'decl', line: lineOf(sf, decl) });
      } else if (stmt.name && ts.isIdentifier(stmt.name)) {
        exports.set(stmt.name.text, { kind: 'decl', line });
      }
    } else if (ts.isExportDeclaration(stmt) && !stmt.moduleSpecifier) {
      if (!stmt.exportClause || !ts.isNamedExports(stmt.exportClause)) continue;
      for (const el of stmt.exportClause.elements) {
        const local = (el.propertyName ?? el.name).text;
        const exported = el.name.text;
        const binding = bindings.get(local);
        if (binding)
          exports.set(exported, {
            kind: 'forward',
            target: binding.target,
            importedName: binding.importedName,
            line,
          });
        else exports.set(exported, { kind: 'decl', line });
      }
    } else if (ts.isExportDeclaration(stmt) && ts.isStringLiteral(stmt.moduleSpecifier)) {
      const target = resolve(stmt.moduleSpecifier.text, path);
      if (!target) continue;
      if (!stmt.exportClause) {
        stars.push({ target, spec: stmt.moduleSpecifier.text, line });
      } else if (ts.isNamespaceExport(stmt.exportClause)) {
        exports.set(stmt.exportClause.name.text, {
          kind: 'forward',
          target,
          importedName: WILDCARD,
          line,
        });
      } else {
        for (const el of stmt.exportClause.elements)
          exports.set(el.name.text, {
            kind: 'forward',
            target,
            importedName: (el.propertyName ?? el.name).text,
            line,
          });
      }
    }
  }
  return { exports, stars };
}

export function check(ctx) {
  const { sources, fixture } = ctx;
  refuseEmptyListing(sources, 'unused exports');

  const parsed = new Map();
  for (const [path, bytes] of sources) {
    if (!CODE.test(path) || path.endsWith('.d.ts')) continue;
    const kind = /\.tsx$/.test(path)
      ? ts.ScriptKind.TSX
      : /\.jsx$/.test(path)
        ? ts.ScriptKind.JSX
        : /\.(?:js|mjs|cjs)$/.test(path)
          ? ts.ScriptKind.JS
          : ts.ScriptKind.TS;
    parsed.set(
      path,
      ts.createSourceFile(path, bytes.toString('utf8'), ts.ScriptTarget.Latest, true, kind)
    );
  }

  const has = (p) => parsed.has(p);
  const resolve = (spec, from) => resolveSpecifier(spec, from, has);

  const models = new Map();
  for (const [path, sf] of parsed) models.set(path, modelOf(path, sf, resolve));

  // Demand: the names other files reach. `used` holds the forwards and stars that
  // carried a demand, so a line that carried none is named.
  const demanded = new Set();
  const wildcard = new Set();
  const used = new Set();
  const surfaces = new Map();

  function surfaceOf(path, seen = new Set()) {
    if (surfaces.has(path)) return surfaces.get(path);
    const m = models.get(path);
    const names = new Set();
    if (!m || seen.has(path)) return names;
    seen.add(path);
    for (const n of m.exports.keys()) names.add(n);
    for (const s of m.stars)
      for (const n of surfaceOf(s.target, seen)) if (n !== 'default') names.add(n);
    surfaces.set(path, names);
    return names;
  }

  function demand(path, nameOf) {
    if (nameOf === WILDCARD) return demandAll(path);
    if (wildcard.has(path)) return;
    demandName(path, nameOf);
  }

  function demandName(path, nameOf) {
    const key = `${path}\0${nameOf}`;
    if (demanded.has(key)) return;
    demanded.add(key);
    for (const twin of platformTwins(path, has)) demandName(twin, nameOf);
    const m = models.get(path);
    if (!m) return;
    const entry = m.exports.get(nameOf);
    if (entry) {
      if (entry.kind === 'forward') {
        used.add(entry);
        demand(entry.target, entry.importedName);
      }
      return;
    }
    if (nameOf === 'default') return;
    for (const s of m.stars) {
      if (!surfaceOf(s.target).has(nameOf)) continue;
      used.add(s);
      demand(s.target, nameOf);
    }
  }

  function demandAll(path) {
    if (wildcard.has(path)) return;
    wildcard.add(path);
    for (const twin of platformTwins(path, has)) demandAll(twin);
    const m = models.get(path);
    if (!m) return;
    for (const n of m.exports.keys()) demandName(path, n);
    for (const s of m.stars) {
      used.add(s);
      demand(s.target, WILDCARD);
    }
  }

  // A namespace import or a variable that holds a whole module demands only the names its
  // references read: `ns.name`, `ns.Type` in a type position. Any other use (passed on,
  // spread, indexed, re-exported) reads every name, so it demands the whole module.
  const isBindingDeclaration = (node) => {
    const p = node.parent;
    return (
      p !== undefined &&
      (ts.isNamespaceImport(p) || ts.isImportClause(p) || ts.isVariableDeclaration(p)) &&
      p.name === node
    );
  };

  // The name a member access or a qualified name names, when `node` is that name and not
  // the object or namespace it is read from.
  const isMemberName = (node, p) =>
    (ts.isPropertyAccessExpression(p) && p.name === node) ||
    (ts.isQualifiedName(p) && p.right === node);

  function demandBinding(path, sf, bound, target) {
    let whole = false;
    const scan = (node) => {
      if (whole) return;
      if (ts.isIdentifier(node) && node.text === bound && !isBindingDeclaration(node)) {
        const p = node.parent;
        if (ts.isPropertyAccessExpression(p) && p.expression === node) demand(target, p.name.text);
        else if (ts.isQualifiedName(p) && p.left === node) demand(target, p.right.text);
        else if (!isMemberName(node, p)) whole = true;
      }
      ts.forEachChild(node, scan);
    };
    scan(sf);
    if (whole) demand(target, WILDCARD);
  }

  // The function a `jest.mock(X, factory)` call takes, when `node` sits inside it.
  const mockFactoryOf = (node) => {
    let fn = node.parent;
    while (fn && !ts.isArrowFunction(fn) && !ts.isFunctionExpression(fn)) {
      if (ts.isSourceFile(fn)) return null;
      fn = fn.parent;
    }
    const mock = fn?.parent;
    return mock !== undefined &&
      ts.isCallExpression(mock) &&
      mock.arguments[1] === fn &&
      ts.isPropertyAccessExpression(mock.expression) &&
      mock.expression.name.text === 'mock'
      ? fn
      : null;
  };

  // `jest.mock(X, () => ({ ...jest.requireActual(X), f: jest.fn() }))` and
  // `jest.mock(X, () => jest.requireActual(X))` forward the module unchanged and override
  // some names, so the call reads no name of it.
  const isMockFactoryForward = (parent, use) => {
    if (!ts.isCallExpression(use) || !ts.isPropertyAccessExpression(use.expression)) return false;
    if (use.expression.name.text !== 'requireActual') return false;
    const fn = mockFactoryOf(use);
    if (!fn) return false;
    if (ts.isSpreadAssignment(parent)) return parent.expression === use;
    return fn.body === use || (ts.isReturnStatement(parent) && parent.expression === use);
  };

  // The value a require(), import() or jest.requireActual() call returns demands what is read
  // through it: `.name` on the call, a destructure of it, or a variable it is bound to.
  function demandCallResult(path, sf, call, target) {
    let use = call;
    while (ts.isAwaitExpression(use.parent) || ts.isParenthesizedExpression(use.parent))
      use = use.parent;
    const parent = use.parent;
    if (isMockFactoryForward(parent, use)) return;
    if (ts.isPropertyAccessExpression(parent) && parent.expression === use)
      return demand(target, parent.name.text);
    if (ts.isVariableDeclaration(parent) && parent.initializer === use) {
      if (ts.isIdentifier(parent.name)) return demandBinding(path, sf, parent.name.text, target);
      if (ts.isObjectBindingPattern(parent.name)) {
        for (const el of parent.name.elements) {
          const key = el.propertyName ?? el.name;
          if (el.dotDotDotToken || !(ts.isIdentifier(key) || ts.isStringLiteral(key)))
            return demand(target, WILDCARD);
          demand(target, key.text);
        }
        return;
      }
    }
    return demand(target, WILDCARD);
  }

  // Every import, namespace import, require(), import() and import type that names
  // a file is a demand on it. A `jest.mock` factory is not: it names no export.
  for (const [path, sf] of parsed) {
    const visit = (node) => {
      if (ts.isImportDeclaration(node) && ts.isStringLiteral(node.moduleSpecifier)) {
        const target = resolve(node.moduleSpecifier.text, path);
        const clause = node.importClause;
        if (target && clause) {
          if (clause.name) demand(target, 'default');
          const named = clause.namedBindings;
          if (named && ts.isNamespaceImport(named))
            demandBinding(path, sf, named.name.text, target);
          else if (named)
            for (const el of named.elements) demand(target, (el.propertyName ?? el.name).text);
        }
      } else if (
        ts.isImportEqualsDeclaration(node) &&
        ts.isExternalModuleReference(node.moduleReference)
      ) {
        const expr = node.moduleReference.expression;
        const target = ts.isStringLiteral(expr) ? resolve(expr.text, path) : null;
        if (target) demand(target, WILDCARD);
      } else if (
        ts.isCallExpression(node) &&
        node.arguments.length > 0 &&
        ts.isStringLiteralLike(node.arguments[0]) &&
        (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
          (ts.isIdentifier(node.expression) && node.expression.text === 'require') ||
          (ts.isPropertyAccessExpression(node.expression) &&
            node.expression.name.text === 'requireActual'))
      ) {
        const target = resolve(node.arguments[0].text, path);
        if (target) demandCallResult(path, sf, node, target);
      } else if (
        ts.isImportTypeNode(node) &&
        ts.isLiteralTypeNode(node.argument) &&
        ts.isStringLiteral(node.argument.literal)
      ) {
        const target = resolve(node.argument.literal.text, path);
        if (target) {
          let head = node.qualifier;
          while (head && ts.isQualifiedName(head)) head = head.left;
          demand(target, head ? head.text : WILDCARD);
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(sf);
  }

  const isDemanded = (path, nameOf) => wildcard.has(path) || demanded.has(`${path}\0${nameOf}`);

  const flagged = [];
  const exportCount = { total: 0 };
  for (const [path, m] of models) {
    if (!isFlaggable(path)) continue;
    for (const [nameOf, entry] of m.exports) {
      exportCount.total += 1;
      const unreached = entry.kind === 'decl' ? !isDemanded(path, nameOf) : !used.has(entry);
      if (unreached)
        flagged.push({ path, line: entry.line, name: nameOf, key: `${path}#${nameOf}` });
    }
    for (const s of m.stars) {
      exportCount.total += 1;
      if (!used.has(s))
        flagged.push({ path, line: s.line, name: `export * from '${s.spec}'`, key: null });
    }
  }

  // The allowlist describes this repository. A `--root` fixture is another tree, so its
  // run does not judge the entries against it.
  const flaggedKeys = new Set(flagged.map((f) => f.key).filter(Boolean));
  const stale = fixture ? [] : [...ALLOWLIST.keys()].filter((key) => !flaggedKeys.has(key));
  const unexempt = flagged.filter((f) => !(f.key && ALLOWLIST.has(f.key)));

  if (stale.length > 0) {
    return {
      notes: [],
      failures: [
        'Stale ALLOWLIST entries (the export is gone or now reached):',
        ...stale.map((key) => `  ${key}`),
      ],
      fix: ['', 'Fix: delete the entry from ALLOWLIST in this script.'],
      ok: [],
    };
  }

  if (unexempt.length > 0) {
    unexempt.sort((a, b) => (a.path === b.path ? a.line - b.line : a.path < b.path ? -1 : 1));
    return {
      notes: [],
      failures: [
        'Exports, barrel lines and star lines that nothing reaches:',
        ...unexempt.map((f) => `  ${f.path}:${f.line} ${f.name}`),
      ],
      fix: [
        '',
        'Fix: remove the export keyword, the barrel line or the star line. A name a',
        '     test imports is reached and is not listed. An export that must stay',
        '     without a reader goes in ALLOWLIST with its reason.',
      ],
      ok: [],
    };
  }

  return {
    notes: [],
    failures: [],
    fix: [],
    ok: [
      `${name}: OK`,
      `  modules checked: ${[...models.keys()].filter(isFlaggable).length}, exports and lines checked: ${exportCount.total}, allowlisted: ${ALLOWLIST.size}`,
    ],
  };
}
