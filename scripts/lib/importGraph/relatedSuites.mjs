// Which suites a set of changed paths reaches.
//
// Jest's `--findRelatedTests` reads one dependency per file, so an index barrel is one node and a
// `require()` inside a function or an `import()` inside a type counts like any import. Most of
// the app then sits in one cycle and a change to nearly any source selects the same half of the
// suite. This reads the tree the way a change propagates instead:
//
//   - a named import or re-export is an edge to the module that declares the name, followed
//     through the barrels between;
//   - a namespace import, a default import or a name no barrel places is an edge to the file
//     named, and that file's own re-exports carry the edge on;
//   - a `require()` or `import()` call is an edge wherever it sits, and `import type` and a
//     specifier marked `type` are not;
//   - the target of `jest.mock`, `jest.requireActual` and `jest.requireMock` is an edge from the
//     file that names it.
//
// A barrel that re-exports a changed module adds the one suite that imports it with the smallest
// closure, so a module that throws when evaluated is still met. A changed path the graph cannot
// place is returned as `fallback`, for the caller to hand to Jest's own selection.

import { createRequire } from 'node:module';

import { resolveSpecifier } from './resolve.mjs';

const require = createRequire(import.meta.url);
const ts = require('typescript');

const CODE = /\.(ts|tsx|js|jsx|mjs|cjs)$/;
const SUITE = /\.test\.(ts|tsx|js|jsx|mjs|cjs)$/;
const MOCKERS = new Set(['mock', 'doMock', 'requireActual', 'requireMock', 'unmock']);

export const isSuite = (path) => SUITE.test(path);

/** Whether the graph holds the path: code under `src/` or `modules/`, not a rust or generated tree. */
export function isPlaced(path, sources) {
  return CODE.test(path) && /^(src|modules)\//.test(path) && sources.has(path);
}

function scriptKind(file) {
  if (file.endsWith('x')) return ts.ScriptKind.TSX;
  return /\.(js|mjs|cjs)$/.test(file) ? ts.ScriptKind.JS : ts.ScriptKind.TS;
}

const exported = (st) => st.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword);
const isDefault = (st) => st.modifiers?.some((m) => m.kind === ts.SyntaxKind.DefaultKeyword);

/** One file's imports, re-exports, own exported names and calls, read from its syntax. */
function parse(file, text) {
  const sf = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, false, scriptKind(file));
  const out = {
    imports: [], // { spec, names: string[] | null } ; null takes the whole module
    reexports: new Map(), // exported name -> { spec, name }
    stars: [], // specs of `export *`
    own: new Set(),
    calls: [], // specs of require(), import() and the jest module mockers
  };
  for (const st of sf.statements) {
    if (ts.isImportDeclaration(st)) {
      const clause = st.importClause;
      const spec = st.moduleSpecifier.text;
      if (!clause) out.imports.push({ spec, names: null });
      else if (clause.isTypeOnly) continue;
      else {
        const bound = clause.namedBindings;
        const named = bound && ts.isNamedImports(bound) ? bound.elements : [];
        const whole = Boolean(clause.name) || (bound && ts.isNamespaceImport(bound));
        const values = named
          .filter((e) => !e.isTypeOnly)
          .map((e) => (e.propertyName ?? e.name).text);
        if (whole) out.imports.push({ spec, names: null });
        else if (values.length > 0) out.imports.push({ spec, names: values });
        else if (!bound) out.imports.push({ spec, names: null });
      }
    } else if (ts.isExportDeclaration(st)) {
      if (st.isTypeOnly) continue;
      if (st.moduleSpecifier) {
        const spec = st.moduleSpecifier.text;
        const clause = st.exportClause;
        if (!clause) out.stars.push(spec);
        else if (ts.isNamespaceExport(clause)) out.imports.push({ spec, names: null });
        else {
          for (const e of clause.elements) {
            if (e.isTypeOnly) continue;
            out.reexports.set(e.name.text, { spec, name: (e.propertyName ?? e.name).text });
          }
        }
      } else if (st.exportClause && ts.isNamedExports(st.exportClause)) {
        for (const e of st.exportClause.elements) out.own.add(e.name.text);
      }
    } else if (exported(st)) {
      if (isDefault(st)) out.own.add('default');
      if (st.name) out.own.add(st.name.text);
      else if (ts.isVariableStatement(st)) {
        for (const d of st.declarationList.declarations) {
          if (ts.isIdentifier(d.name)) out.own.add(d.name.text);
          else
            for (const el of d.name.elements ?? [])
              if (ts.isIdentifier(el.name)) out.own.add(el.name.text);
        }
      }
    } else if (ts.isExportAssignment(st)) {
      out.own.add('default');
    }
  }
  const visit = (node) => {
    if (ts.isCallExpression(node)) {
      const [arg] = node.arguments;
      const callee = node.expression;
      const literal = arg && (ts.isStringLiteral(arg) || ts.isNoSubstitutionTemplateLiteral(arg));
      const lazy =
        callee.kind === ts.SyntaxKind.ImportKeyword ||
        (ts.isIdentifier(callee) && callee.text === 'require') ||
        (ts.isPropertyAccessExpression(callee) &&
          ts.isIdentifier(callee.expression) &&
          callee.expression.text === 'jest' &&
          MOCKERS.has(callee.name.text));
      if (lazy && literal) out.calls.push(arg.text);
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return out;
}

/** The graph over one read of the tree: file to the set of files a change in the target reaches. */
export function buildGraph(sources) {
  const has = (p) => sources.has(p);
  const files = [...sources.keys()].filter((f) => isPlaced(f, sources));
  const parsed = new Map(files.map((f) => [f, parse(f, sources.get(f).toString('utf8'))]));
  const resolve = (spec, from) => resolveSpecifier(spec, from, (p) => parsed.has(p) && has(p));

  // The module declaring `name`, following re-exports from `file`.
  function origin(file, name, seen = new Set()) {
    const key = `${file}\0${name}`;
    if (seen.has(key)) return null;
    seen.add(key);
    const p = parsed.get(file);
    if (!p) return null;
    if (p.own.has(name)) return file;
    const hit = p.reexports.get(name);
    if (hit) {
      const to = resolve(hit.spec, file);
      return to ? (origin(to, hit.name, seen) ?? to) : null;
    }
    for (const spec of p.stars) {
      const to = resolve(spec, file);
      const found = to && origin(to, name, seen);
      if (found) return found;
    }
    return null;
  }

  const edges = new Map(); // file -> Set(file) it depends on
  const raw = new Map(); // file -> Set(file) it names in an import, before a barrel is read through
  const reexportOf = new Map(); // file -> Set(file) it re-exports from
  for (const [file, p] of parsed) {
    const deps = new Set();
    const named = new Set();
    const through = new Set();
    for (const { spec, names } of p.imports) {
      const to = resolve(spec, file);
      if (!to) continue;
      named.add(to);
      if (names === null) deps.add(to);
      else for (const n of names) deps.add(origin(to, n) ?? to);
    }
    for (const spec of p.calls) {
      const to = resolve(spec, file);
      if (to) {
        named.add(to);
        deps.add(to);
      }
    }
    for (const spec of p.stars) {
      const to = resolve(spec, file);
      if (to) {
        deps.add(to);
        through.add(to);
      }
    }
    for (const { spec } of p.reexports.values()) {
      const to = resolve(spec, file);
      if (to) {
        deps.add(to);
        through.add(to);
      }
    }
    edges.set(file, deps);
    raw.set(file, named);
    if (through.size > 0) reexportOf.set(file, through);
  }
  return { edges, raw, reexportOf };
}

function reverse(edges) {
  const rev = new Map();
  for (const [from, tos] of edges) {
    for (const to of tos) {
      if (!rev.has(to)) rev.set(to, new Set());
      rev.get(to).add(from);
    }
  }
  return rev;
}

function closure(graph, start) {
  const seen = new Set([start]);
  const queue = [start];
  while (queue.length > 0) {
    for (const next of graph.get(queue.pop()) ?? []) {
      if (!seen.has(next)) {
        seen.add(next);
        queue.push(next);
      }
    }
  }
  return seen;
}

/**
 * `{ suites, fallback }` for `changed`, over `sources` (path to bytes). `suites` is sorted. A
 * changed path the graph does not hold is in `fallback`, whole.
 */
export function relatedSuites(sources, changed) {
  const graph = buildGraph(sources);
  const rev = reverse(graph.edges);
  const rerev = reverse(graph.reexportOf);
  const suites = new Set();
  const fallback = [];
  for (const path of changed) {
    if (!graph.edges.has(path)) {
      fallback.push(path);
      continue;
    }
    for (const f of closure(rev, path)) if (isSuite(f)) suites.add(f);
    // Each barrel that re-exports the changed module, however many barrels deep.
    for (const barrel of closure(rerev, path)) {
      if (barrel === path) continue;
      let best = null;
      let bestSize = Infinity;
      for (const [file, named] of graph.raw) {
        if (!isSuite(file) || !named.has(barrel)) continue;
        const size = closure(graph.edges, file).size;
        if (size < bestSize || (size === bestSize && file < best)) {
          best = file;
          bestSize = size;
        }
      }
      if (best) suites.add(best);
    }
  }
  return { suites: [...suites].sort(), fallback };
}
