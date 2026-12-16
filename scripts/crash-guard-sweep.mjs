#!/usr/bin/env node
// Static sweep for the latent crash this codebase's audit checked by hand:
// JSON.parse not inside try/catch and not via the safeJsonParse helper.
// Exits non-zero on a finding. Rust unwrap and expect in an FFI export is
// check-rust-ffi-panic-boundaries.
//
// Usage:
//   node scripts/crash-guard-sweep.mjs                 # full src/** tree (CI)
//   node scripts/crash-guard-sweep.mjs file1 file2     # only these files (pre-commit)

import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { treeSources } from './lib/indexedSources.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const SRC_DIR = path.join(ROOT, 'src');

// Generated bundles hold vendored third-party source on single lines megabytes
// long. They are not hand-written components, and the structural scan is
// quadratic in line length.
function isGenerated(name) {
  return name.endsWith('.generated.ts') || name.endsWith('.generated.tsx');
}

// What the full sweep reads, keyed by absolute path: the index, so another
// session's unsaved file in this checkout is never the subject.
const TREE_TEXT = new Map();

function walk(dir, exts, out = []) {
  for (const [rel, bytes] of treeSources(ROOT, [path.relative(ROOT, dir)])) {
    const parts = rel.split('/');
    if (parts.includes('node_modules') || parts.slice(0, -1).includes('generated')) continue;
    const name = parts[parts.length - 1];
    if (!exts.some((e) => name.endsWith(e)) || isGenerated(name)) continue;
    const abs = path.join(ROOT, rel);
    TREE_TEXT.set(abs, bytes.toString('utf8'));
    out.push(abs);
  }
  return out;
}

const readSource = (file) => TREE_TEXT.get(file) ?? fs.readFileSync(file, 'utf8');

// Replace string/template/regex literals and comments with spaces so structural
// scanning (braces, keywords) never trips over text inside them. Length and line
// breaks are preserved so reported line numbers stay accurate.
function stripNoise(src) {
  const out = src.split('');
  let i = 0;
  const n = src.length;
  const blank = (start, end) => {
    for (let k = start; k < end && k < n; k++) {
      if (out[k] !== '\n') out[k] = ' ';
    }
  };
  while (i < n) {
    const c = src[i];
    const next = src[i + 1];
    if (c === '/' && next === '/') {
      let j = i + 2;
      while (j < n && src[j] !== '\n') j++;
      blank(i, j);
      i = j;
    } else if (c === '/' && next === '*') {
      let j = i + 2;
      while (j < n && !(src[j] === '*' && src[j + 1] === '/')) j++;
      blank(i, Math.min(j + 2, n));
      i = j + 2;
    } else if (c === '"' || c === "'" || c === '`') {
      const quote = c;
      let j = i + 1;
      while (j < n) {
        if (src[j] === '\\') {
          j += 2;
          continue;
        }
        if (src[j] === quote) break;
        // Template literals can contain ${...} with real code, but for our
        // structural scan treating them as opaque is safe and conservative.
        j++;
      }
      blank(i, Math.min(j + 1, n));
      i = j + 1;
    } else {
      i++;
    }
  }
  return out.join('');
}

// (b) JSON.parse not inside try/catch and not via safeJsonParse.
// JSON.parse(JSON.stringify(...)) is a deep-clone idiom that cannot throw on the
// stringified input, so it is exempt. Try coverage is tracked by depth: a site is
// safe if it sits inside the brace range opened by a `try {`.
function checkJsonParse(file, rawLines, clean, findings) {
  const cleanLines = clean.split('\n');

  // Build per-line "inside a try block" flag via a depth stack of try openings.
  const insideTry = new Array(cleanLines.length).fill(false);
  let depth = 0;
  const tryDepths = [];
  for (let i = 0; i < cleanLines.length; i++) {
    const line = cleanLines[i];
    // A try on this line opens at the current depth (its `{` increments depth).
    const tryHere = /\btry\b\s*\{/.test(line) || /\btry\b\s*$/.test(line);
    insideTry[i] = tryDepths.length > 0;
    if (tryHere) tryDepths.push(depth);
    for (const ch of line) {
      if (ch === '{') depth++;
      else if (ch === '}') {
        depth--;
        if (tryDepths.length && depth === tryDepths[tryDepths.length - 1]) {
          tryDepths.pop();
        }
      }
    }
    // Re-evaluate after processing the line so a try opened here covers the body.
    if (tryHere) insideTry[i] = true;
  }

  for (let i = 0; i < cleanLines.length; i++) {
    const line = cleanLines[i];
    let from = 0;
    let col;
    while ((col = line.indexOf('JSON.parse', from)) !== -1) {
      from = col + 10;
      const rest = line.slice(col);
      // Deep-clone idiom JSON.parse(JSON.stringify(...)) cannot throw on the input.
      if (/^JSON\.parse\(\s*JSON\.stringify/.test(rest)) continue;
      if (insideTry[i]) continue;
      // Already guarded via the safeJsonParse helper definition itself.
      if (/safeJsonParse/.test(line)) continue;
      findings.push({
        file,
        line: i + 1,
        text: rawLines[i].trim(),
        msg: 'JSON.parse outside try/catch (use safeJsonParse or wrap in try/catch)',
      });
    }
  }
}

function scanTsFile(file, findings) {
  const raw = readSource(file);
  const clean = stripNoise(raw);
  const rawLines = raw.split('\n');
  const rel = path.relative(ROOT, file);

  checkJsonParse(rel, rawLines, clean, findings);
}

function isTest(abs) {
  return (
    abs.includes(`${path.sep}__tests__${path.sep}`) ||
    abs.endsWith('.test.ts') ||
    abs.endsWith('.test.tsx')
  );
}

function resolveTargets(args) {
  if (args.length === 0) {
    return walk(SRC_DIR, ['.ts', '.tsx']).filter((f) => !isTest(f));
  }
  // Explicit file list (pre-commit changed files). Filter to relevant trees.
  const ts = [];
  for (const a of args) {
    const abs = path.resolve(ROOT, a);
    if (!fs.existsSync(abs)) continue;
    if (
      (abs.endsWith('.ts') || abs.endsWith('.tsx')) &&
      abs.startsWith(SRC_DIR + path.sep) &&
      !isGenerated(path.basename(abs)) &&
      !isTest(abs)
    ) {
      ts.push(abs);
    }
  }
  return ts;
}

function main() {
  const args = process.argv.slice(2).filter((a) => !a.startsWith('--'));
  const ts = resolveTargets(args);

  const findings = [];
  for (const f of ts) scanTsFile(f, findings);

  for (const f of findings) {
    console.error(`error ${f.file}:${f.line}  unguarded JSON.parse\n    ${f.msg}\n    ${f.text}`);
  }

  console.log('\ncrash-guard-sweep summary');
  console.log(`  scanned: ${ts.length} TS/TSX`);
  console.log(`  unguarded JSON.parse: ${findings.length}`);

  if (findings.length > 0) {
    console.log(`\n${findings.length} issue(s). Fix or guard before commit.`);
    process.exit(1);
  }
  console.log('\nno crash-guard issues.');
}

main();
