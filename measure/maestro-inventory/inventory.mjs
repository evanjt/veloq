#!/usr/bin/env node
// Inventory every Maestro flow under .maestro: its tags, the date it last
// changed, the screens it opens, the helpers it calls, and every place in the
// repository that names it by path. Writes inventory.json and a tab table.
//
//   node measure/maestro-inventory/inventory.mjs [out-dir]

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const yaml = require('js-yaml');

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '../..');
const outDir = path.resolve(process.argv[2] ?? path.join(root, 'measure/maestro-inventory'));
const maestro = path.join(root, '.maestro');

function walk(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) return walk(p);
    return e.name.endsWith('.yaml') ? [p] : [];
  });
}

const git = (...args) => execFileSync('git', ['-C', root, ...args], { encoding: 'utf8' }).trim();

// Files that may run a flow by path: scripts, workflows, package.json, other flows.
const referrers = git('ls-files', 'scripts', '.github', 'package.json', '.maestro', 'justfile')
  .split('\n')
  .filter(Boolean)
  .map((f) => ({ file: f, text: fs.readFileSync(path.join(root, f), 'utf8') }));

function header(source) {
  const [head] = source.split(/\n---\s*\n/);
  try {
    return yaml.load(head) ?? {};
  } catch {
    return {};
  }
}

function commands(source) {
  const parts = source.split(/\n---\s*\n/);
  if (parts.length < 2) return [];
  try {
    return yaml.load(parts.slice(1).join('\n---\n')) ?? [];
  } catch {
    return [];
  }
}

function visit(cmds, out) {
  if (!Array.isArray(cmds)) return;
  for (const c of cmds) {
    if (typeof c === 'string') {
      out.steps.push(c);
      continue;
    }
    if (!c || typeof c !== 'object') continue;
    for (const [k, v] of Object.entries(c)) {
      out.steps.push(k);
      if (k === 'openLink') out.links.add(typeof v === 'string' ? v : v?.link);
      if (k === 'runFlow') {
        const file = typeof v === 'string' ? v : v?.file;
        if (file) out.helpers.add(file);
        if (v?.commands) visit(v.commands, out);
        if (v?.env?.LINK) out.links.add(v.env.LINK);
      }
      if (k === 'repeat' || k === 'retry') visit(v?.commands, out);
      if (k === 'assertVisible' || k === 'extendedWaitUntil' || k === 'assertNotVisible') {
        const sel = k === 'extendedWaitUntil' ? (v?.visible ?? v?.notVisible) : v;
        const id = typeof sel === 'string' ? sel : (sel?.id ?? sel?.text);
        if (id) out.asserts.add(String(id));
      }
      if (k === 'tapOn') {
        const id = typeof v === 'string' ? v : (v?.id ?? v?.text);
        if (id) out.taps.add(String(id));
      }
    }
  }
}

const flows = walk(maestro)
  .filter((p) => !p.includes(`${path.sep}helpers${path.sep}`) && path.basename(p) !== 'config.yaml')
  .map((abs) => {
    const rel = path.relative(root, abs);
    const source = fs.readFileSync(abs, 'utf8');
    const head = header(source);
    const out = { steps: [], links: new Set(), helpers: new Set(), asserts: new Set(), taps: new Set() };
    visit(commands(source), out);
    const name = path.basename(rel);
    const inMaestro = path.relative(maestro, abs);
    const refs = referrers
      .filter((r) => r.file !== rel && (r.text.includes(inMaestro) || r.text.includes(rel)))
      .map((r) => r.file);
    return {
      flow: rel,
      tags: Array.isArray(head.tags) ? head.tags : [],
      lastChanged: git('log', '-1', '--format=%cs', '--', rel),
      created: git('log', '--diff-filter=A', '--format=%cs', '--', rel).split('\n').pop(),
      lines: source.split('\n').length,
      steps: out.steps.length,
      links: [...out.links].filter(Boolean),
      helpers: [...out.helpers],
      asserts: [...out.asserts],
      taps: [...out.taps],
      referencedBy: refs,
      name,
    };
  });

fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(path.join(outDir, 'inventory.json'), JSON.stringify(flows, null, 1));
const rows = flows.map((f) =>
  [f.flow, f.tags.join(','), f.lastChanged, f.steps, f.links.join(' '), f.helpers.join(' '), f.referencedBy.join(' ')].join('\t')
);
fs.writeFileSync(path.join(outDir, 'inventory.tsv'), ['flow\ttags\tlast\tsteps\tlinks\thelpers\treferencedBy', ...rows].join('\n') + '\n');
console.log(`${flows.length} flows inventoried into ${outDir}`);
