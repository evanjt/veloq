// Two import graphs of src/ and what each becomes under a candidate change.
//   load:   what evaluating a file evaluates. Static imports and re-exports that carry a value.
//   runs:   load plus every lazy require() and import(), so what running a file can evaluate.
//   select: what Jest's haste map reads as a dependency, which `--findRelatedTests` walks. Every
//           import that is not `import type`, and every require() or import() anywhere in the
//           file, lazy or inside a type.
// Variants: an import of a barrel names the module declaring each symbol (shared barrels only,
// or every index barrel), lazy edges dropped, src/shared to src/features edges dropped.
// Usage: node measure/barrel-cycle/graph.mjs [--json OUT]
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ts = require('typescript');
const root = process.cwd();
const SHARED_BARRELS = new Set(['src/shared/app/index.ts', 'src/shared/ui/index.ts']);

const files = [];
function walk(dir) {
  if (!fs.existsSync(dir)) return;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) {
      if (!['node_modules', 'rust', 'android', 'ios'].includes(e.name)) walk(p);
    } else if (/\.(ts|tsx|js|jsx)$/.test(e.name) && !e.name.endsWith('.d.ts')) files.push(path.relative(root, p));
  }
}
walk('src');
walk('modules/veloqrs/src');
const has = new Set(files);
const isTest = (p) => /(^|\/)__tests__\//.test(p);
const isSuite = (p) => isTest(p) && /\.test\.tsx?$/.test(p);
const isBarrel = (p) => /\/index\.tsx?$/.test(p) && !p.startsWith('src/app/');

function resolve(spec, from) {
  if (spec === 'veloqrs') return has.has('modules/veloqrs/src/index.ts') ? 'modules/veloqrs/src/index.ts' : null;
  let base;
  if (spec.startsWith('@/')) base = `src/${spec.slice(2)}`;
  else if (spec.startsWith('.')) base = path.posix.normalize(path.posix.join(path.posix.dirname(from), spec));
  else return null;
  const tries = [base, `${base}.ts`, `${base}.tsx`, `${base}.js`, `${base}.jsx`, `${base}/index.ts`, `${base}/index.tsx`, `${base}/index.js`];
  return tries.find((c) => has.has(c)) ?? null;
}

// Per file: edges { to, names, value, lazy }. names is null when the whole module is taken.
const edges = new Map();
const named = new Map(); // file -> Map(exported name -> { to, name }) for re-exports
const stars = new Map(); // file -> [to] for `export *`
const declared = new Map(); // file -> Set(names declared in the file itself)
const mocks = new Map();
for (const f of files) {
  const text = fs.readFileSync(f, 'utf8');
  const sf = ts.createSourceFile(f, text, ts.ScriptTarget.Latest, false, f.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  const out = [];
  const re = new Map();
  const star = [];
  const own = new Set();
  for (const st of sf.statements) {
    if (ts.isImportDeclaration(st)) {
      const to = resolve(st.moduleSpecifier.text, f);
      if (!to) continue;
      const c = st.importClause;
      if (!c) out.push({ to, names: null, value: true });
      else if (c.isTypeOnly) continue;
      else if (c.name || (c.namedBindings && ts.isNamespaceImport(c.namedBindings))) out.push({ to, names: null, value: true });
      else {
        const els = c.namedBindings.elements;
        out.push({ to, names: els.map((e) => (e.propertyName ?? e.name).text), value: els.some((e) => !e.isTypeOnly) });
      }
    } else if (ts.isExportDeclaration(st) && st.moduleSpecifier) {
      const to = resolve(st.moduleSpecifier.text, f);
      if (!to) continue;
      if (!st.exportClause) {
        if (!st.isTypeOnly) out.push({ to, names: null, value: true });
        star.push(to);
      } else if (ts.isNamespaceExport(st.exportClause)) {
        if (!st.isTypeOnly) out.push({ to, names: null, value: true });
      } else {
        const els = st.exportClause.elements;
        for (const e of els) re.set(e.name.text, { to, name: (e.propertyName ?? e.name).text });
        if (!st.isTypeOnly) out.push({ to, names: els.map((e) => (e.propertyName ?? e.name).text), value: els.some((e) => !e.isTypeOnly) });
      }
    } else if (st.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword)) {
      if (st.name) own.add(st.name.text);
      else if (ts.isVariableStatement(st)) for (const d of st.declarationList.declarations) if (ts.isIdentifier(d.name)) own.add(d.name.text);
    } else if (ts.isExportDeclaration(st) && st.exportClause && ts.isNamedExports(st.exportClause)) {
      for (const e of st.exportClause.elements) own.add(e.name.text);
    }
  }
  for (const m of text.matchAll(/\b(?:require|import|requireActual|requireMock)\(\s*['"]([^'"]+)['"]/g)) {
    const to = resolve(m[1], f);
    if (to) out.push({ to, names: null, value: false, lazy: true });
  }
  edges.set(f, out);
  named.set(f, re);
  stars.set(f, star);
  declared.set(f, own);
  if (isTest(f)) {
    const m = [...text.matchAll(/jest\.(?:mock|doMock)\(\s*['"]([^'"]+)['"]/g)].map((x) => resolve(x[1], f)).filter(Boolean);
    mocks.set(f, new Set(m));
  }
}

// The module that declares `name`, following re-exports from `file`.
function origin(file, name, seen = new Set()) {
  if (seen.has(file)) return null;
  seen.add(file);
  if (declared.get(file)?.has(name)) return file;
  const hit = named.get(file)?.get(name);
  if (hit) return origin(hit.to, hit.name, seen) ?? hit.to;
  for (const to of stars.get(file) ?? []) {
    const o = origin(to, name, seen);
    if (o) return o;
  }
  return null;
}

function build({ graph, through = () => false, dropLazy = false, dropSharedToFeatures = false }) {
  const g = new Map();
  for (const [f, list] of edges) {
    const tos = new Set();
    for (const e of list) {
      if (graph === 'load' && !e.value) continue;
      if (graph === 'runs' && !e.value && !e.lazy) continue;
      if (e.lazy && dropLazy) continue;
      if (dropSharedToFeatures && f.startsWith('src/shared/') && e.to.startsWith('src/features/')) continue;
      if (e.names && through(e.to) && !isBarrel(f)) for (const n of e.names) tos.add(origin(e.to, n) ?? e.to);
      else tos.add(e.to);
    }
    g.set(f, tos);
  }
  return g;
}

function largestCycle(g) {
  let index = 0;
  let best = [];
  const idx = new Map(), low = new Map(), on = new Set(), stack = [];
  for (const start of g.keys()) {
    if (idx.has(start)) continue;
    const work = [[start, [...g.get(start)], 0]];
    idx.set(start, index); low.set(start, index++); stack.push(start); on.add(start);
    while (work.length) {
      const top = work[work.length - 1];
      const v = top[0];
      if (top[2] < top[1].length) {
        const w = top[1][top[2]++];
        if (!g.has(w)) continue;
        if (!idx.has(w)) {
          idx.set(w, index); low.set(w, index++); stack.push(w); on.add(w);
          work.push([w, [...g.get(w)], 0]);
        } else if (on.has(w)) low.set(v, Math.min(low.get(v), idx.get(w)));
      } else {
        work.pop();
        if (work.length) { const p = work[work.length - 1][0]; low.set(p, Math.min(low.get(p), low.get(v))); }
        if (low.get(v) === idx.get(v)) {
          const comp = [];
          let w;
          do { w = stack.pop(); on.delete(w); comp.push(w); } while (w !== v);
          if (comp.length > best.length) best = comp;
        }
      }
    }
  }
  return best;
}

function closure(g, start, cut) {
  const seen = new Set([start]);
  const q = [start];
  while (q.length) for (const w of g.get(q.pop()) ?? []) if (!seen.has(w) && !cut?.has(w)) { seen.add(w); q.push(w); }
  return seen;
}

const pct = (a, p) => { const s = [...a].sort((x, y) => x - y); return s.length ? s[Math.min(s.length - 1, Math.floor((s.length * p) / 100))] : 0; };
const suites = files.filter(isSuite);
const sources = files.filter((f) => !isTest(f) && f.startsWith('src/'));
const every = (to) => isBarrel(to);
const shared = (to) => SHARED_BARRELS.has(to);
const variants = {
  'load today': { graph: 'load' },
  'load, shared barrels named through': { graph: 'load', through: shared },
  'load, every barrel named through': { graph: 'load', through: every },
  'select today': { graph: 'select' },
  'select, shared barrels named through': { graph: 'select', through: shared },
  'select, every barrel named through': { graph: 'select', through: every },
  'select, no lazy edge': { graph: 'select', dropLazy: true },
  'select, no shared to features edge': { graph: 'select', dropSharedToFeatures: true },
  'select, every barrel through, no shared to features': { graph: 'select', through: every, dropSharedToFeatures: true },
  'select, every barrel through, no lazy edge': { graph: 'select', through: every, dropLazy: true },
  'runs today': { graph: 'runs' },
  'runs, every barrel named through': { graph: 'runs', through: every },
  'runs, every barrel through, no shared to features': { graph: 'runs', through: every, dropSharedToFeatures: true },
};
const report = {};
const detail = {};
for (const [label, v] of Object.entries(variants)) {
  const g = build(v);
  const src = new Map([...g].filter(([f]) => !isTest(f)));
  const big = new Set(largestCycle(src));
  const loads = suites.map((t) => closure(g, t, v.graph === 'load' ? mocks.get(t) : undefined).size);
  const rev = new Map();
  for (const [f, tos] of g) for (const to of tos) { if (!rev.has(to)) rev.set(to, new Set()); rev.get(to).add(f); }
  const rel = sources.map((f) => [...closure(rev, f)].filter(isSuite).length);
  report[label] = {
    cycle: big.size,
    barrelsInCycle: [...SHARED_BARRELS].filter((b) => big.has(b)).length,
    suiteClosure: { p50: pct(loads, 50), p75: pct(loads, 75), p90: pct(loads, 90), sum: loads.reduce((a, b) => a + b, 0), over500: loads.filter((n) => n > 500).length },
    related: { p25: pct(rel, 25), p50: pct(rel, 50), p75: pct(rel, 75), over500: rel.filter((n) => n > 500).length, under50: rel.filter((n) => n < 50).length },
  };
  detail[label] = { cycle: [...big], loads: Object.fromEntries(suites.map((t, i) => [t, loads[i]])), related: Object.fromEntries(sources.map((f, i) => [f, rel[i]])) };
}
const sharedToFeatures = [...edges].flatMap(([f, l]) => (f.startsWith('src/shared/') && !isTest(f) ? l.filter((e) => e.to.startsWith('src/features/') && (e.value || e.lazy)).map((e) => `${f} ${e.lazy ? 'lazy' : 'static'}`) : []));
const count = (b, pick) => [...edges].filter(([f, l]) => pick(f) && l.some((e) => e.to === b && !e.lazy)).length;
console.log(JSON.stringify({
  sources: sources.length,
  suites: suites.length,
  importers: Object.fromEntries([...SHARED_BARRELS].map((b) => [b, count(b, (f) => !isTest(f))])),
  suitesMocking: Object.fromEntries([...SHARED_BARRELS].map((b) => [b, [...mocks].filter(([, m]) => m.has(b)).length])),
  sharedToFeatures: { edges: sharedToFeatures.length, lazy: sharedToFeatures.filter((x) => x.endsWith('lazy')).length, files: new Set(sharedToFeatures.map((x) => x.split(' ')[0])).size },
  ...report,
}, null, 1));
const i = process.argv.indexOf('--json');
if (i > 0) fs.writeFileSync(process.argv[i + 1], JSON.stringify({ ...detail, sharedToFeatures }));
