// Scratch rewrite for a timing: every named import of a barrel becomes imports of the modules
// that declare the names. Run it, time the suites, then `git checkout -- src`.
// Usage: node measure/barrel-cycle/rewrite.mjs shared|every [path prefix]
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ts = require('typescript');
const [which, prefix = 'src/'] = process.argv.slice(2);
const SHARED = new Set(['src/shared/app/index.ts', 'src/shared/ui/index.ts']);

const files = [];
(function walk(dir) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.posix.join(dir, e.name);
    if (e.isDirectory()) walk(p);
    else if (/\.(ts|tsx)$/.test(e.name) && !e.name.endsWith('.d.ts')) files.push(p);
  }
})('src');
const has = new Set(files);
const isTest = (p) => /(^|\/)__tests__\//.test(p);
const isBarrel = (p) => /\/index\.tsx?$/.test(p) && !p.startsWith('src/app/');
const through = which === 'every' ? isBarrel : (p) => SHARED.has(p);

function resolve(spec, from) {
  let base;
  if (spec.startsWith('@/')) base = `src/${spec.slice(2)}`;
  else if (spec.startsWith('.')) base = path.posix.normalize(path.posix.join(path.posix.dirname(from), spec));
  else return null;
  return [base, `${base}.ts`, `${base}.tsx`, `${base}/index.ts`, `${base}/index.tsx`].find((c) => has.has(c)) ?? null;
}

const parsed = new Map();
const named = new Map();
const stars = new Map();
const declared = new Map();
for (const f of files) {
  const text = fs.readFileSync(f, 'utf8');
  const sf = ts.createSourceFile(f, text, ts.ScriptTarget.Latest, true, f.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  parsed.set(f, { text, sf });
  const re = new Map(), star = [], own = new Set();
  for (const st of sf.statements) {
    if (ts.isExportDeclaration(st) && st.moduleSpecifier) {
      const to = resolve(st.moduleSpecifier.text, f);
      if (!to) continue;
      if (!st.exportClause) star.push(to);
      else if (ts.isNamedExports(st.exportClause))
        for (const e of st.exportClause.elements) re.set(e.name.text, { to, name: (e.propertyName ?? e.name).text });
    } else if (ts.isExportDeclaration(st) && st.exportClause && ts.isNamedExports(st.exportClause)) {
      for (const e of st.exportClause.elements) own.add(e.name.text);
    } else if (st.modifiers?.some((m) => m.kind === ts.SyntaxKind.ExportKeyword)) {
      if (st.name) own.add(st.name.text);
      else if (ts.isVariableStatement(st)) for (const d of st.declarationList.declarations) if (ts.isIdentifier(d.name)) own.add(d.name.text);
    }
  }
  named.set(f, re); stars.set(f, star); declared.set(f, own);
}

// The declaring module and the name it declares, following renames.
function origin(file, name, seen = new Set()) {
  if (seen.has(file)) return null;
  seen.add(file);
  if (declared.get(file)?.has(name)) return { file, name };
  const hit = named.get(file)?.get(name);
  if (hit) return origin(hit.to, hit.name, seen) ?? { file: hit.to, name: hit.name };
  for (const to of stars.get(file) ?? []) {
    const o = origin(to, name, seen);
    if (o) return o;
  }
  return null;
}

let changed = 0, moved = 0, kept = 0;
for (const f of files) {
  if (isTest(f) || isBarrel(f) || !f.startsWith(prefix)) continue;
  const { text, sf } = parsed.get(f);
  const edits = [];
  for (const st of sf.statements) {
    if (!ts.isImportDeclaration(st) || !st.importClause || st.importClause.name) continue;
    const nb = st.importClause.namedBindings;
    if (!nb || !ts.isNamedImports(nb)) continue;
    const to = resolve(st.moduleSpecifier.text, f);
    if (!to || !through(to)) continue;
    const groups = new Map();
    for (const e of nb.elements) {
      const o = origin(to, (e.propertyName ?? e.name).text);
      const spec = o && o.file !== to ? `@/${o.file.slice(4).replace(/\.tsx?$/, '')}` : st.moduleSpecifier.text;
      if (o && o.file !== to) moved++; else kept++;
      const typeOnly = st.importClause.isTypeOnly || e.isTypeOnly;
      const src = o && o.file !== to ? o.name : (e.propertyName ?? e.name).text;
      const local = e.name.text;
      const item = `${typeOnly ? 'type ' : ''}${src === local ? local : `${src} as ${local}`}`;
      if (!groups.has(spec)) groups.set(spec, []);
      groups.get(spec).push(item);
    }
    edits.push({ start: st.getStart(), end: st.getEnd(), text: [...groups].map(([spec, items]) => `import { ${items.join(', ')} } from '${spec}';`).join('\n') });
  }
  if (!edits.length) continue;
  let out = text;
  for (const e of edits.reverse()) out = out.slice(0, e.start) + e.text + out.slice(e.end);
  fs.writeFileSync(f, out);
  changed++;
}
console.log(JSON.stringify({ which, prefix, files: changed, namesMoved: moved, namesKept: kept }));
