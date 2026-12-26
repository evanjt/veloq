#!/usr/bin/env node
// Every `id:` a Maestro flow asserts has to resolve to a `testID` the tree
// renders. A flow that names an id nothing renders fails at that step and every
// step after it never runs, so one stale assertion silently retires the rest of
// the flow. Nothing else notices: `.maestro` is not typechecked, the flows run
// on a device no CI runs, and a green `npm test` says nothing about them. It has
// happened: a rename moved a `testID` across fourteen files, touched no flow,
// and the flow failed before the two things it existed to check for eight days.
//
// Resolving is not a substring search. A templated id, `strength-period-${p.id}`
// over four periods, produces four ids and none of them appears in `src` as a
// literal, so a plain check flags the correct id as loudly as the wrong one.
// Each template becomes a pattern instead: the literal parts have to match and
// `${...}` stands for a non-empty run that carries no hyphen boundary of its
// own choosing. An id resolves if it equals a literal `testID` or matches a
// pattern.
//
// What cannot be read stays in `scripts/baselines/maestro-id-baseline.json`, the ratchet
// shape `lint-rgba-literals.mjs` and `lint-feature-imports.mjs` use: an
// unresolved id the baseline never listed fails, and an id the tree has already
// beaten fails with the line to delete, so ground a sweep takes is not given
// back.
//
// Resolving is not enough for a sheet's close button. An Android sheet that
// only shows something draws none, since system back dismisses it, so a flow
// that taps `closeTestID` on every platform fails on Android at that step. A
// command naming one has to sit under a `runFlow` gated to iOS, or be optional.

import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join, dirname, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadAll } from 'js-yaml';

import { landingMode } from './lib/baselineRatchet.mjs';
import { treeView } from './lib/indexedSources.mjs';
import { guardRoot } from './lib/guardArgs.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const flagValue = (name, fallback) => {
  const i = process.argv.indexOf(name);
  return i === -1 ? fallback : resolve(process.argv[i + 1]);
};
const ROOT = guardRoot(import.meta.url);
const BASELINE_FILE = flagValue('--baseline', join(HERE, 'baselines', 'maestro-id-baseline.json'));
const SRC = join(ROOT, 'src');
const FLOWS = join(ROOT, '.maestro');

const tree = treeView(ROOT, [relative(ROOT, SRC), relative(ROOT, FLOWS)]);

function walk(dir, test) {
  return tree.files(dir, (rel) => test(rel.slice(rel.lastIndexOf('/') + 1)));
}

/** Every `testID` the tree renders, as literals and as patterns. */
export function collectTestIds(files) {
  const literals = new Set();
  const patterns = [];
  const unreadable = [];
  // A prefix an object sets for a consumer: `editable={{ testIDPrefix: 'section' }}`.
  const prefixes = new Set();
  // A template a consumer builds from such a prefix, `${testIDPrefix}-3d-toggle`.
  const prefixed = [];

  const readTemplate = (template, file) => {
    const pattern = templateToPattern(template);
    if (pattern) patterns.push({ pattern, source: template, file });
    else if (PREFIXED_TEMPLATE.test(template)) prefixed.push({ template, file });
    else unreadable.push({ source: template, file });
  };

  for (const file of files) {
    const source = tree.text(file);

    // `testID="a-literal"`, and the props that carry one down to it:
    // `containerTestID`, `rowTestID` and the rest all end in the same word.
    for (const m of source.matchAll(/\b\w*[Tt]estID="([^"]+)"/g)) literals.add(m[1]);

    // `rowTestIDPrefix="pool-stroke-row-"` gives each row the prefix and its index.
    for (const m of source.matchAll(/\b\w*[Tt]estIDPrefix="([^"]+)"/g)) {
      const escaped = m[1].replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      patterns.push({ pattern: new RegExp(`^${escaped}[^\\s]+$`), source: m[1], file });
    }

    for (const m of source.matchAll(/\b\w*[Tt]estIDPrefix:\s*(?:'([^']+)'|"([^"]+)")/g)) {
      prefixes.add(m[1] ?? m[2]);
    }

    // `TextField` takes its error line and reveal control from the id it is
    // given: `${testID}-error` and `${testID}-reveal`.
    for (const element of source.matchAll(/<TextField\b([\s\S]*?)\/>/g)) {
      for (const m of element[1].matchAll(/\btestID="([^"]+)"/g)) {
        literals.add(`${m[1]}-error`);
        literals.add(`${m[1]}-reveal`);
      }
    }

    // A bare `testID: 'a-literal'` in a props object or a constants table.
    for (const m of source.matchAll(/\b\w*[Tt]estID:\s*(?:'([^']+)'|"([^"]+)")/g)) {
      literals.add(m[1] ?? m[2]);
    }

    // A constant a component hands to its `testID` prop:
    // `export const MAP_UNAVAILABLE_TEST_ID = 'map-unavailable'`.
    for (const m of source.matchAll(/\b[A-Z][A-Z0-9_]*_TEST_ID\s*=\s*(?:'([^']+)'|"([^"]+)")/g)) {
      literals.add(m[1] ?? m[2]);
    }

    // A local the component hands to its `testID`: `const id = \`row-${entry.id}\``.
    const localId = /\bconst\s+(?:id|testId|testID|\w+TestI[dD])\s*=\s*`([^`]+)`/g;
    for (const m of source.matchAll(localId)) readTemplate(m[1], file);

    // A templated `testID: \`row-${option.id}\`` in an options object, which a
    // row component hands to each control it draws.
    for (const m of source.matchAll(/\b\w*[Tt]estID:\s*`([^`]+)`/g)) readTemplate(m[1], file);

    // `testID={...}` holds an expression, not just a literal: a ternary picking
    // between two ids, a concatenation, a template. Take every string it
    // mentions rather than trying to evaluate it, because every id the
    // expression can produce is one of them.
    for (const expression of bracedTestIdProps(source)) {
      for (const m of expression.matchAll(/'([^']+)'|"([^"]+)"/g)) literals.add(m[1] ?? m[2]);
      for (const m of expression.matchAll(/`([^`]+)`/g)) readTemplate(m[1], file);
    }
  }

  // Each prefix the tree sets is applied to every such template, so
  // `${testIDPrefix}-3d-toggle` under the prefix `activity-map` resolves
  // `activity-map-3d-toggle`. The suffix is the one a consumer appends: the
  // prefix alone resolves nothing, and a near miss of the suffix is refused.
  for (const prefix of prefixes) {
    for (const { template, file } of prefixed) {
      const expanded = template.replace(PREFIXED_TEMPLATE, (_, suffix) => prefix + suffix);
      if (!expanded.includes('${')) {
        literals.add(expanded);
        continue;
      }
      const pattern = templateToPattern(expanded);
      if (pattern) patterns.push({ pattern, source: expanded, file });
      else unreadable.push({ source: expanded, file });
    }
  }

  for (const prop of ID_PROPS) {
    composedIds(files, tree, literals, (template, file) => readTemplate(template, file), prop);
  }

  return { literals, patterns, unreadable };
}

/**
 * The props a component builds its test ids from. `ChartCard` takes a `blockId` and renders it
 * as the card's `testID` and `${blockId}-header`, so an id given as `blockId="hr-zones"` renders.
 */
const ID_PROPS = ['testID', 'blockId'];

/**
 * The `{ name, given, passed }` of each JSX element in a file that carries `prop`: the
 * component it draws, the literal id it is given, and whether it hands on its own `prop`.
 * Only attributes of the element itself are read, not those of an element inside a prop.
 */
export function testIdElements(source, prop = 'testID') {
  const handOn = new RegExp(`^\\{\\s*${prop}\\s*\\}`);
  const found = [];
  for (const open of source.matchAll(/<([A-Z]\w*)\b/g)) {
    let depth = 0;
    let given;
    let passed = false;
    for (let i = open.index + open[0].length; i < source.length; i += 1) {
      const c = source[i];
      if (depth === 0 && c === '>') break;
      if (depth === 0 && source.startsWith(`${prop}=`, i) && /\s/.test(source[i - 1] ?? '')) {
        const value = source.slice(i + prop.length + 1);
        const literal = /^"([^"]+)"/.exec(value);
        if (literal) given = literal[1];
        else if (handOn.test(value)) passed = true;
      }
      if (c === '"' || c === "'" || c === '`') {
        const end = source.indexOf(c, i + 1);
        if (end === -1) break;
        i = end;
      } else if (c === '{') depth += 1;
      else if (c === '}') depth -= 1;
    }
    if (given !== undefined || passed) found.push({ name: open[1], given, passed });
  }
  return found;
}

/**
 * A component that builds its ids from the `prop` it is given, `${testID}-allow`, produces the
 * ids of every id passed to it, directly or through a component that hands its own `prop` on.
 * Each such id is resolved against the templates the component holds, and a component that
 * renders the prop itself as its `testID` produces the id unchanged.
 */
function composedIds(files, tree, literals, readTemplate, prop) {
  const nameOf = (file) => file.slice(file.lastIndexOf('/') + 1).replace(/\.\w+$/, '');
  const templates = new Map();
  const given = new Map();
  const handsOn = new Map();
  for (const file of files) {
    const own = nameOf(file);
    const source = tree.text(file);
    const opener = '${' + prop + '}';
    const found = [...source.matchAll(new RegExp(`\`(\\$\\{${prop}\\}[^\`]*)\``, 'g'))].map(
      (m) => m[1]
    );
    if (prop !== 'testID' && new RegExp(`\\btestID=\\{\\s*${prop}\\s*\\}`).test(source)) {
      found.push(opener);
    }
    if (found.length > 0) templates.set(own, { file, found: [...new Set(found)] });
    for (const element of testIdElements(source, prop)) {
      if (element.given !== undefined) {
        given.set(element.name, (given.get(element.name) ?? new Set()).add(element.given));
      }
      if (element.passed) {
        handsOn.set(element.name, (handsOn.get(element.name) ?? new Set()).add(own));
      }
    }
  }
  const idsOf = (name, seen = new Set()) => {
    if (seen.has(name)) return new Set();
    seen.add(name);
    const ids = new Set(given.get(name));
    for (const from of handsOn.get(name) ?? []) {
      for (const id of idsOf(from, seen)) ids.add(id);
    }
    return ids;
  };
  for (const [name, { file, found }] of templates) {
    for (const id of idsOf(name)) {
      for (const template of found) {
        const expanded = id + template.slice(prop.length + 3);
        if (expanded.includes('${')) readTemplate(expanded, file);
        else literals.add(expanded);
      }
    }
  }
}

/** A template that opens with a `testIDPrefix` interpolation and a `-` suffix. */
const PREFIXED_TEMPLATE = /^\$\{(?:[\w.]+\.)?\w*[Tt]estIDPrefix\}(-.*)$/;

/** Every `…testID={…}` expression in a file, brace-balanced. */
export function bracedTestIdProps(source) {
  const found = [];
  for (const m of source.matchAll(/\b(\w*[Tt]estID)=\{/g)) {
    found.push(...braced(source.slice(m.index), `${m[1]}={`).slice(0, 1));
  }
  return found;
}

/** Each `{...}` expression opened by `open`, brace-balanced. */
export function braced(source, open) {
  const found = [];
  let at = source.indexOf(open);
  while (at !== -1) {
    let depth = 0;
    let i = at + open.length - 1;
    for (; i < source.length; i += 1) {
      if (source[i] === '{') depth += 1;
      else if (source[i] === '}') {
        depth -= 1;
        if (depth === 0) break;
      }
    }
    found.push(source.slice(at + open.length, i));
    at = source.indexOf(open, i === source.length ? at + open.length : i);
  }
  return found;
}

/** A template has to be anchored by this much literal text to discriminate. */
const MIN_ANCHOR = 4;

/**
 * A template literal as a regex over the ids it can produce, or `null` when it
 * cannot discriminate.
 *
 * `${...}` becomes `[^\s]+`, a non-empty run: an interpolated id, index or
 * label never contains whitespace, and nothing weaker would distinguish
 * `activity-card-x-distance` from `activity-card-x-duration`.
 *
 * A template that opens with an interpolation is refused. `${testID}-${id}`
 * is a component composing an id its parent passed in, so it has no prefix of
 * its own and its pattern would match nearly every id in the tree, resolving
 * the wrong ones as readily as the right ones. A pattern that resolves
 * everything resolves nothing, and the honest answer is that this template
 * cannot be checked from here: the ids it produces are the parent's, and the
 * parent's own literal is what the guard sees.
 */
export function templateToPattern(template) {
  if (template.startsWith('${')) return null;

  const literalParts = template.split(/\$\{[^}]*\}/);
  const anchor = literalParts.join('').length;
  if (anchor < MIN_ANCHOR) return null;

  const escaped = literalParts.map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
  return new RegExp(`^${escaped.join('[^\\s]+')}$`);
}

/**
 * The ids a helper waits on or captures by, read from the `env` of the
 * `runFlow` that calls it. A `READY` a capture waits for is an assertion like
 * any `id:`, and a `shot.yaml` `ID` that renders nothing skips its capture
 * without failing, so both are read here.
 */
const WAIT_ENV = {
  'capture-design-ref.yaml': ['READY', 'TARGET'],
  'open-link.yaml': ['TARGET'],
  'shot.yaml': ['ID'],
};

export function envWaitIds(text) {
  const ids = [];
  const visit = (node) => {
    if (Array.isArray(node)) {
      for (const item of node) visit(item);
      return;
    }
    if (node === null || typeof node !== 'object') return;
    const run = node.runFlow;
    const helper = typeof run?.file === 'string' ? run.file.split('/').pop() : undefined;
    for (const key of WAIT_ENV[helper] ?? []) {
      const value = run.env?.[key];
      if (typeof value === 'string' && !isComputedId(value)) ids.push(value);
    }
    for (const value of Object.values(node)) visit(value);
  };
  try {
    visit(loadAll(text));
  } catch {
    // A flow that does not parse is `check-maestro-flows.mjs`'s to report.
  }
  return ids;
}

/** Every `id:` the flows assert, with the flows that assert it. */
export function collectFlowIds(files) {
  const byId = new Map();
  for (const file of files) {
    const text = tree.text(file);
    // The open-link helper asserts the id its caller passes, so the caller's
    // literal is the id to resolve and the helper's `${TARGET}` has none.
    // Flow maps write the key inline, `element: { id: "x" }`, not only at a line start.
    const ids = [
      ...[...text.matchAll(/(?<![\w.-])id:\s*"([^"]+)"/g)]
        .map((m) => m[1])
        .filter((id) => !isComputedId(id)),
      ...[...text.matchAll(/open-link\.yaml\s+env:\s+LINK:.*\s+TARGET:\s*"([^"]+)"/g)]
        .map((m) => m[1])
        .filter((id) => !isComputedId(id)),
      ...envWaitIds(text),
    ];
    for (const id of ids) {
      if (!byId.has(id)) byId.set(id, new Set());
      byId.get(id).add(file);
    }
  }
  return byId;
}

/**
 * Ids the operating system draws, which no component renders and so no `testID`
 * can name. On iOS, UIKit identifies a native stack header's back button as
 * `BackButton` and the bar above a number pad as `Toolbar`.
 */
export const PLATFORM_IDS = new Set(['BackButton', 'Toolbar']);

/** An id inside the operating system's own dialogs, which no component of ours renders. */
export function isPlatformDialogId(id) {
  return id.startsWith('android:id/') || id.startsWith('com.android.');
}

export function resolvesInTree(id, rendered) {
  const { literals, patterns } = rendered;
  if (PLATFORM_IDS.has(id) || literals.has(id) || patterns.some((p) => p.pattern.test(id)))
    return true;
  // Maestro reads `a|b` as either alternative, and a shot is taken when one of them shows.
  if (id.includes('|')) return id.split('|').some((alt) => resolvesInTree(alt, rendered));
  const wanted = flowIdPattern(id);
  return wanted !== null && [...literals].some((literal) => wanted.test(literal));
}

/**
 * A flow id Maestro reads as a pattern, or `null` for a plain id that resolves
 * by equality. `theme-button-${THEME}` fills in its interpolation, and
 * `route-overlay-.*` is a regex: Maestro matches an `id` against both.
 */
export function flowIdPattern(id) {
  if (/\.[*+]/.test(id)) {
    try {
      return new RegExp(`^${id}$`);
    } catch {
      return null;
    }
  }
  return id.includes('${') ? templateToPattern(id) : null;
}

/**
 * An id a flow computes while it runs, `${output.layerKey}`, has no literal in
 * the flow for this guard to read. Taking it would fail a flow that is correct.
 */
export function isComputedId(id) {
  return id.startsWith('${');
}

/**
 * Whether a source file under `src` can render on a device. A test is read by
 * Jest only, so an id its fixture strings mention is not one any screen draws,
 * and taking it would keep a flow green that fails on the handset at that step.
 */
export function rendersOnDevice(rel) {
  if (!/\.tsx?$/.test(rel) || rel.endsWith('.d.ts')) return false;
  if (/(^|\/)__(tests|mocks)__\//.test(rel)) return false;
  return !/\.(test|spec)\.tsx?$/.test(rel);
}

/** Every literal `closeTestID` a `SheetHeader` is given, which iOS alone draws. */
export function collectIosOnlyIds(files) {
  const ids = new Set();
  for (const file of files) {
    for (const element of tree.text(file).matchAll(/<SheetHeader\b([\s\S]*?)\/>/g)) {
      for (const m of element[1].matchAll(/\bcloseTestID=(?:"([^"]+)"|\{\s*'([^']+)'\s*\})/g)) {
        ids.add(m[1] ?? m[2]);
      }
    }
  }
  return ids;
}

/**
 * Each id in `iosOnly` a flow names outside an iOS gate, as `{ id, file }`.
 * A `when` block is a condition rather than a step, and an optional step is
 * skipped where its element is missing, so neither counts.
 */
export function ungatedIosOnlyIds(files, iosOnly) {
  const found = [];
  const visit = (node, platform, file) => {
    if (Array.isArray(node)) {
      for (const item of node) visit(item, platform, file);
      return;
    }
    if (node === null || typeof node !== 'object' || node.optional === true) return;
    const gate = node.when?.platform;
    const here = typeof gate === 'string' ? gate.toLowerCase() : platform;
    for (const [key, value] of Object.entries(node)) {
      if (key === 'when') continue;
      if (key === 'id' && typeof value === 'string' && iosOnly.has(value) && here !== 'ios') {
        found.push({ id: value, file });
      } else {
        visit(value, here, file);
      }
    }
  };
  for (const file of files) {
    try {
      visit(loadAll(tree.text(file)), null, file);
    } catch {
      // A flow that does not parse is `check-maestro-flows.mjs`'s to report.
    }
  }
  return found;
}

function main() {
  const sources = tree.files(SRC, rendersOnDevice);
  const flowFiles = walk(FLOWS, (n) => /\.ya?ml$/.test(n));
  const rendered = collectTestIds(sources);
  const asserted = collectFlowIds(flowFiles);

  const ungated = ungatedIosOnlyIds(flowFiles, collectIosOnlyIds(sources));
  if (ungated.length > 0) {
    console.error('A Maestro flow names a sheet close button Android does not draw:');
    for (const { id, file } of ungated) console.error(`  ${id}\n    in ${relative(ROOT, file)}`);
    console.error(
      '\nTap it under a runFlow gated to `platform: iOS`, and press `back` on Android.'
    );
    process.exit(1);
  }

  // The OS draws its own dialogs, so an id in the platform's namespace is not ours to render.
  const unresolved = [...asserted.keys()]
    .filter((id) => !isPlatformDialogId(id) && !resolvesInTree(id, rendered))
    .sort();

  const baseline = existsSync(BASELINE_FILE)
    ? JSON.parse(readFileSync(BASELINE_FILE, 'utf8'))
    : { unresolved: [] };
  const allowed = new Set(baseline.unresolved ?? []);

  if (process.argv.includes('--write-baseline')) {
    writeFileSync(BASELINE_FILE, `${JSON.stringify({ unresolved }, null, 2)}\n`);
    console.log(`maestro id guard: baseline written, ${unresolved.length} unresolved`);
    return;
  }

  const added = unresolved.filter((id) => !allowed.has(id));
  const beaten = [...allowed].filter((id) => !unresolved.includes(id)).sort();

  if (process.argv.includes('--lower')) {
    if (beaten.length > 0) {
      const kept = (baseline.unresolved ?? []).filter((id) => unresolved.includes(id));
      writeFileSync(BASELINE_FILE, `${JSON.stringify({ unresolved: kept }, null, 2)}\n`);
      console.log(`${BASELINE_FILE}\tmaestro-ids`);
    }
    return;
  }

  if (added.length > 0) {
    console.error('A Maestro flow asserts an id the tree does not render:');
    for (const id of added) {
      const flows = [...asserted.get(id)].map((f) => relative(ROOT, f)).sort();
      console.error(`  ${id}\n    asserted by ${flows.join(', ')}`);
    }
    console.error('\nRename the flow to the id the component renders, or render the id.');
    console.error('A flow fails at the step that names it and runs nothing after.');
    process.exit(1);
  }

  if (beaten.length > 0 && landingMode()) {
    console.log(`${beaten.length} baseline ids now render, to be dropped at landing.`);
  } else if (beaten.length > 0) {
    console.error('Ids the baseline still lists that the tree now renders. Delete them:');
    for (const id of beaten) console.error(`  ${id}`);
    console.error(`\nFrom ${relative(ROOT, BASELINE_FILE)}, or the ground is given back.`);
    process.exit(1);
  }

  console.log(
    `maestro id guard: ${asserted.size} ids asserted, ${unresolved.length} unresolved at baseline.`
  );
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main();
