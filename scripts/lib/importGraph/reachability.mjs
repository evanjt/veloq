// A module is dead if nothing real reaches it. A barrel naming a module does not
// make it reachable: the largest block of dead TypeScript this repo has carried
// was fifteen components whose only importer was their feature's index.ts. They
// type-checked, formatted, bundled and grepped like live code, so every other
// check passed them. This rule encodes the rule that catches the whole class.
//
// A module under src/ is flagged when:
//   (a) nothing imports it at all, or
//   (b) every importer is an index barrel and no real file ever imports one of
//       its exported symbols through the chain of barrels that re-export it.
//
// Reachability is propagated by SYMBOL, not by file. A real file importing
// { Button } from '@/shared/ui' reaches only the module the barrel maps Button
// to. Names are matched exactly - Button never satisfies IconButton,
// AnimatedButton or TipButtons, and DataSection never satisfies
// SupportingDataSection. A near-miss on that trap once cost the wrong deletion.
//
// Not flagged, because they are reachable without an importer:
//   - src/app/** - Expo Router discovers routes by path convention.
//   - anything named by require(), dynamic import(), jest.mock(), app.json,
//     app.config.js or a prebuild plugin.
//   - .d.ts declarations, which are not modules.
// Modules reached only from a test are reported separately as test-only. That is a different
// judgement and does not fail the rule.

import { platformTwins, resolveSpecifier } from './resolve.mjs';

export const name = 'lint:reachability';
export const label = 'Reachability';
export const catches =
  'a module nothing imports, left behind after its caller went, and reads the whole tree';

const WILDCARD = '*';

// Directories no judgement reads: build output, native projects and caches.
const SKIP_DIRS = new Set([
  'node_modules',
  '.git',
  'ios',
  'android',
  'coverage',
  '.expo',
  'target',
]);

const ROOT_FILES = [
  'app.json',
  'app.config.js',
  'babel.config.js',
  'react-native.config.js',
  'metro.config.js',
];

const CODE_EXT = /\.(?:ts|tsx|js|jsx|mjs|cjs)$/;
// Both shapes the repo uses: the central src/__tests__ tree and a __tests__
// directory sitting next to the code it covers.
const isTest = (p) => /(?:^|\/)__tests__\//.test(p) || /\.(?:test|spec)\.tsx?$/.test(p);
const isRoute = (p) => p.startsWith('src/app/');
// An index.tsx under src/app/ is a route, not a barrel.
const isBarrel = (p) => /(?:^|\/)index\.tsx?$/.test(p) && !isRoute(p);
const isDeclaration = (p) => p.endsWith('.d.ts');
const isModule = (p) =>
  p.startsWith('src/') && /\.tsx?$/.test(p) && !isDeclaration(p) && !isRoute(p) && !isTest(p);

// --- parsing -------------------------------------------------------------

// Names bound by an import/export clause. WILDCARD means the whole module
// surface is demanded (namespace import, side-effect import, `export *`).
function parseClause(clause) {
  const names = new Set();
  let text = clause.trim().replace(/^type\s+/, '');
  if (text === '') return names;
  if (/^\*\s+as\s/.test(text)) return new Set([WILDCARD]);
  const braceStart = text.indexOf('{');
  if (braceStart === -1) {
    if (/\*\s+as\s/.test(text)) names.add(WILDCARD);
    if (/^[A-Za-z_$][\w$]*/.test(text)) names.add('default');
    return names;
  }
  const head = text.slice(0, braceStart).replace(/,\s*$/, '').trim();
  if (head !== '') names.add('default');
  const body = text.slice(braceStart + 1, text.lastIndexOf('}'));
  for (const piece of body.split(',')) {
    const p = piece.trim().replace(/^type\s+/, '');
    if (p === '') continue;
    const m = /^([A-Za-z_$][\w$]*|default)\b/.exec(p);
    if (m) names.add(m[1]);
  }
  return names;
}

// Static edges out of a file: { spec, names, kind }. The kind matters for
// barrels - a re-export forwards someone else's demand, while a plain import
// means the barrel itself uses the value and is a real consumer of it.
function parseImports(src) {
  const out = [];
  const re =
    /(?:^|[\s;}])(import|export)\s+((?:type\s+)?(?:\*\s+as\s+[\w$]+|\{[\s\S]*?\}|[\w$]+(?:\s*,\s*(?:\{[\s\S]*?\}|\*\s+as\s+[\w$]+))?))\s*from\s*['"]([^'"]+)['"]/g;
  let m;
  while ((m = re.exec(src)))
    out.push({
      spec: m[3],
      names: parseClause(m[2]),
      kind: m[1] === 'import' ? 'import' : 'reexport',
    });
  const star = /(?:^|[\s;}])export\s+(?:type\s+)?\*(?:\s+as\s+[\w$]+)?\s*from\s*['"]([^'"]+)['"]/g;
  while ((m = star.exec(src)))
    out.push({ spec: m[1], names: new Set([WILDCARD]), kind: 'reexport' });
  const side = /(?:^|[\s;}])import\s*['"]([^'"]+)['"]/g;
  while ((m = side.exec(src))) out.push({ spec: m[1], names: new Set([WILDCARD]), kind: 'import' });
  return out;
}

// Paths named at runtime rather than by a static import. Treated as full
// consumers: the module surface is demanded and the target stays alive.
function parseDynamic(src, bareStrings) {
  const out = [];
  const re =
    /(?:require|import|jest\.mock|jest\.doMock|jest\.requireActual)\s*\(\s*['"]([^'"]+)['"]/g;
  let m;
  while ((m = re.exec(src))) out.push(m[1]);
  // A plain path string in app.json or a prebuild plugin is a reference. Only config files get
  // this: inside TS the same string is a static import already parsed by name.
  if (!bareStrings) return out;
  const pathish = /['"](\.{1,2}\/[\w./@-]+|@\/[\w./-]+)['"]/g;
  while ((m = pathish.exec(src))) out.push(m[1]);
  return out;
}

// Names a module exports itself, used to decide which `export *` source
// satisfies a demanded name.
function parseOwnExports(src) {
  const names = new Set();
  let m;
  const decl =
    /(?:^|[\s;}])export\s+(?:declare\s+)?(?:default\s+)?(?:async\s+)?(?:const|let|var|function\s*\*?|class|interface|type|enum|abstract\s+class)\s+([A-Za-z_$][\w$]*)/g;
  while ((m = decl.exec(src))) names.add(m[1]);
  const localList = /(?:^|[\s;}])export\s*\{([\s\S]*?)\}\s*(?!from)/g;
  while ((m = localList.exec(src))) {
    for (const piece of m[1].split(',')) {
      const p = piece.trim().replace(/^type\s+/, '');
      if (p === '') continue;
      const as = /\bas\s+([A-Za-z_$][\w$]*|default)\s*$/.exec(p);
      names.add(as ? as[1] : (/^([A-Za-z_$][\w$]*)/.exec(p) || [])[1]);
    }
  }
  if (/(?:^|[\s;}])export\s+default\b/.test(src)) names.add('default');
  return names;
}

// Re-exports of a barrel: exported name -> { file, name }, plus the `export *`
// sources whose own exports have to be consulted for an unlisted name.
function parseReExports(src, file, has) {
  const named = new Map();
  const stars = [];
  let m;
  const list = /(?:^|[\s;}])export\s*(?:type\s*)?\{([\s\S]*?)\}\s*from\s*['"]([^'"]+)['"]/g;
  while ((m = list.exec(src))) {
    const target = resolveSpecifier(m[2], file, has);
    if (!target) continue;
    for (const piece of m[1].split(',')) {
      const p = piece.trim().replace(/^type\s+/, '');
      if (p === '') continue;
      const as = /^([A-Za-z_$][\w$]*|default)\s+as\s+([A-Za-z_$][\w$]*|default)$/.exec(p);
      if (as) named.set(as[2], { file: target, name: as[1] });
      else {
        const n = (/^([A-Za-z_$][\w$]*|default)/.exec(p) || [])[1];
        if (n) named.set(n, { file: target, name: n });
      }
    }
  }
  const star =
    /(?:^|[\s;}])export\s+(?:type\s+)?\*(?:\s+as\s+([\w$]+))?\s*from\s*['"]([^'"]+)['"]/g;
  while ((m = star.exec(src))) {
    const target = resolveSpecifier(m[2], file, has);
    if (target) stars.push({ file: target, namespaced: Boolean(m[1]), ns: m[1] || null });
  }
  return { named, stars };
}

// --- graph ---------------------------------------------------------------

/** The graph over one read of the tree: files parsed lazily, each once. */
function graphOver(sources) {
  const has = (p) => sources.has(p);
  const files = new Map();
  const surfaceCache = new Map();

  function load(file) {
    if (files.has(file)) return files.get(file);
    const src = sources.get(file).toString('utf8');
    const entry = {
      src,
      imports: parseImports(src),
      ownExports: parseOwnExports(src),
      reExports: parseReExports(src, file, has),
    };
    files.set(file, entry);
    return entry;
  }

  // Every name a module exposes, following `export *` chains.
  function exportSurface(file, seen = new Set()) {
    if (surfaceCache.has(file)) return surfaceCache.get(file);
    if (seen.has(file)) return new Set();
    seen.add(file);
    const entry = load(file);
    const names = new Set(entry.ownExports);
    for (const [n] of entry.reExports.named) names.add(n);
    for (const s of entry.reExports.stars) {
      if (s.namespaced) {
        // `export * as ns from './m'` publishes exactly one name, `ns`.
        if (s.ns) names.add(s.ns);
        continue;
      }
      for (const n of exportSurface(s.file, seen)) names.add(n);
    }
    surfaceCache.set(file, names);
    return names;
  }

  // Walk demand from one consumer edge, marking every module the names actually
  // land on. Barrels forward demand; they are not the destination.
  function markDemand(target, names, reached, seen = new Set()) {
    const key = `${target}::${[...names].sort().join(',')}`;
    if (seen.has(key)) return;
    seen.add(key);
    reached.add(target);
    for (const twin of platformTwins(target, has)) markDemand(twin, names, reached, seen);
    if (!isBarrel(target)) return;

    const entry = load(target);
    // An index.ts that composes rather than only re-exports is real code once reached, so its
    // plain imports are real consumption.
    for (const edge of entry.imports) {
      if (edge.kind !== 'import') continue;
      const dep = resolveSpecifier(edge.spec, target, has);
      if (dep && dep.startsWith('src/')) markDemand(dep, edge.names, reached, seen);
    }

    const { named, stars } = entry.reExports;
    const wildcard = names.has(WILDCARD);
    const wanted = wildcard ? [...named.keys()] : [...names];

    for (const n of wanted) {
      const hit = named.get(n);
      if (hit) markDemand(hit.file, new Set([hit.name]), reached, seen);
    }
    for (const s of stars) {
      if (wildcard || s.namespaced) {
        markDemand(s.file, new Set([WILDCARD]), reached, seen);
        continue;
      }
      const surface = exportSurface(s.file);
      const forwarded = [...names].filter((n) => surface.has(n));
      if (forwarded.length > 0) markDemand(s.file, new Set(forwarded), reached, seen);
    }
  }

  function propagate(consumers) {
    const reached = new Set();
    for (const file of consumers) {
      const entry = load(file);
      for (const { spec, names } of entry.imports) {
        const target = resolveSpecifier(spec, file, has);
        if (!target || !target.startsWith('src/')) continue;
        markDemand(target, names, reached);
      }
      for (const spec of parseDynamic(entry.src, !/\.tsx?$/.test(file))) {
        const target = resolveSpecifier(spec, file, has);
        if (target && target.startsWith('src/')) markDemand(target, new Set([WILDCARD]), reached);
      }
    }
    return reached;
  }

  return { propagate };
}

/**
 * The files under `prefix/` that the rule reads, skipping build and cache directories.
 * Reads the keys of the one read, not the disk.
 */
function walk(sources, prefix) {
  return [...sources.keys()].filter(
    (f) => f.startsWith(`${prefix}/`) && !f.split('/').some((part) => SKIP_DIRS.has(part))
  );
}

/** Runs the rule over the one read in `ctx`, which names the rule's inputs. */
export function check(ctx) {
  const { sources, allow } = ctx;
  const graph = graphOver(sources);
  const srcFiles = walk(sources, 'src').filter((f) => CODE_EXT.test(f));
  if (srcFiles.length === 0) {
    throw new Error(`${name}: no source files under src. Wrong root?`);
  }
  const modules = srcFiles.filter(isModule);

  // Config and native-plugin files can name a src path without importing it.
  const configFiles = [
    ...ROOT_FILES,
    ...walk(sources, 'config').filter((f) => /\.(?:js|json|ts)$/.test(f)),
    ...walk(sources, 'modules').filter((f) => CODE_EXT.test(f) && !f.includes('/rust/')),
    ...walk(sources, 'scripts').filter((f) => /\.(?:js|mjs|cjs|ts)$/.test(f)),
  ].filter((f) => sources.has(f));

  // Real code: everything under src/ that is not a test, plus routes, plus the
  // config surface. Barrels are included as consumers only through the demand
  // they forward, never as the reason a module is alive.
  const realConsumers = [
    ...srcFiles.filter((f) => /\.tsx?$/.test(f) && !isTest(f) && !isBarrel(f) && !isDeclaration(f)),
    ...configFiles,
  ];
  const testConsumers = srcFiles.filter(isTest);

  const reachedReal = graph.propagate(realConsumers);
  const reachedTest = graph.propagate(testConsumers);

  const dead = [];
  const testOnly = [];
  for (const m of modules) {
    if (reachedReal.has(m)) continue;
    if (allow.has(m)) continue;
    (reachedTest.has(m) ? testOnly : dead).push(m);
  }
  dead.sort();
  testOnly.sort();

  const notes = [];
  const failures = [];
  const fix = [];
  const ok = [];

  const staleAllowed = [];
  for (const path of allow.keys()) {
    if (!sources.has(path)) staleAllowed.push(`${path} does not exist`);
    else if (reachedReal.has(path)) staleAllowed.push(`${path} is reachable from real code`);
  }
  if (staleAllowed.length > 0) {
    failures.push('Stale ALLOWLIST entries (the reason for the exemption no longer holds):');
    for (const line of staleAllowed) failures.push(`  ${line}`);
    fix.push('Fix: delete the entry from ALLOWLIST in this script.');
    return { notes, failures, fix, ok };
  }

  if (testOnly.length > 0) {
    notes.push('Test-only modules (reached from tests but from no real code):');
    for (const f of testOnly) notes.push(`  ${f}`);
    notes.push('');
  }

  // A dead module and an unused barrel are different judgements. A module
  // nothing can reach is a defect. A barrel nobody imports is unused surface,
  // which is worth knowing but is a style call, so it does not fail the rule.
  const deadModules = dead.filter((f) => !isBarrel(f));
  const unusedBarrels = dead.filter((f) => isBarrel(f));

  if (unusedBarrels.length > 0) {
    notes.push('Unused barrels (nothing imports them; not a failure):');
    for (const f of unusedBarrels) notes.push(`  ${f}`);
    notes.push('');
  }

  if (deadModules.length > 0) {
    failures.push('Unreachable modules (no importer, or barrel-only with no symbol consumer):');
    for (const f of deadModules) failures.push(`  ${f}`);
    fix.push('Fix: delete the module, or import one of its symbols from real code.');
    fix.push('     A re-export in an index.ts is not a consumer. If the module must');
    fix.push('     stay, add it to ALLOWLIST in this script with a reason.');
    return { notes, failures, fix, ok };
  }

  ok.push(`${name}: OK`);
  ok.push(
    `  modules checked: ${modules.length}, reachable: ${modules.length - testOnly.length}, test-only: ${testOnly.length}, allowlisted: ${allow.size}`
  );
  return { notes, failures, fix, ok };
}
