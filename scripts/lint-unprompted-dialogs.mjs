#!/usr/bin/env node
// A warning the athlete did not ask for goes to the notification panel, never
// into a dialog. A dialog is for what the athlete's own tap asks, or a screen
// they opened. Two things this guard refuses:
//
// - A dialog raiser (`inform`, `confirmAction`, `chooseAction`) called inside a
//   `useEffect` or `useLayoutEffect` body, which runs on mount and on a change
//   the athlete never made. A call through a function named in the same file,
//   or through a ref holding one, counts as the effect's own. A file whose
//   effect raises one for a screen the athlete opened is listed in
//   `scripts/baselines/unprompted-dialog-baseline.json` with the reason. A listed file with no such call is stale, and a listing with
//   no reason fails.
// - A background module (launch restore, a linked browser's request, sign-out
//   cleanup) importing the dialog module at all. Those post to the panel through
//   `postPanelNotice`.
//
// Not counted: tests under `src/__tests__/`.

import { readFileSync } from 'node:fs';
import { join, dirname, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { treeView } from './lib/indexedSources.mjs';
import { guardRoot } from './lib/guardArgs.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const flagValue = (name, fallback) => {
  const i = process.argv.indexOf(name);
  return i === -1 ? fallback : resolve(process.argv[i + 1]);
};

const ROOT = guardRoot(import.meta.url);
const BASELINE_FILE = flagValue(
  '--baseline',
  join(HERE, 'baselines', 'unprompted-dialog-baseline.json')
);
const SRC = join(ROOT, 'src');

const EXEMPT = ['src/__tests__/', 'src/shared/ui/'];

/** Modules that run with no screen open: the athlete only ever reads the panel from them. */
const BACKGROUND = [
  'src/features/settings/lib/lifecycleRegistration.ts',
  'src/features/settings/lib/garmin/garminLinkRequests.ts',
  'src/features/settings/lib/heldImport.ts',
];

const RAISER = /\b(?:inform|confirmAction|chooseAction)\s*\(/;
const EFFECT = /\buse(?:Layout)?Effect\s*\(/g;
const DIALOG_IMPORT = /from\s+['"]@\/shared\/ui\/dialog['"]/;

/** Source with comments and string bodies blanked, so a bracket in text never counts. */
function blanked(text) {
  return text
    .replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, ' '))
    .replace(/\/\/[^\n]*/g, (m) => ' '.repeat(m.length))
    .replace(
      /'(?:[^'\\\n]|\\.)*'|"(?:[^"\\\n]|\\.)*"|`(?:[^`\\]|\\.)*`/g,
      (m) => m[0] + ' '.repeat(Math.max(0, m.length - 2)) + m[0]
    );
}

/** The text of each effect call's argument list. */
function effectBodies(text) {
  const bodies = [];
  EFFECT.lastIndex = 0;
  for (let m = EFFECT.exec(text); m; m = EFFECT.exec(text)) {
    let depth = 1;
    let i = m.index + m[0].length;
    const start = i;
    while (i < text.length && depth > 0) {
      if (text[i] === '(') depth += 1;
      else if (text[i] === ')') depth -= 1;
      i += 1;
    }
    bodies.push(text.slice(start, i));
  }
  return bodies;
}

/** Text from `start` to the first `;` outside any bracket, or to where the enclosing block closes. */
function statementFrom(text, start) {
  let depth = 0;
  let i = start;
  while (i < text.length) {
    const c = text[i];
    if (c === '(' || c === '[' || c === '{') depth += 1;
    else if (c === ')' || c === ']' || c === '}') {
      if (depth === 0) break;
      depth -= 1;
      if (depth === 0 && c === '}' && text.slice(start, i).trimStart().startsWith('function'))
        return text.slice(start, i + 1);
    } else if (c === ';' && depth === 0) break;
    i += 1;
  }
  return text.slice(start, i);
}

const FUNCTION_DECL = /\bfunction\s+([A-Za-z_$][\w$]*)\s*\(/g;
const CONST_DECL = /\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=/g;
const REF_INIT =
  /\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=\s*useRef\s*(?:<[^>]*>)?\s*\(\s*([A-Za-z_$][\w$]*)\s*\)/g;
const REF_ASSIGN = /\b([A-Za-z_$][\w$]*)\.current\s*=\s*([A-Za-z_$][\w$]*)\b/g;

/** Each function the file names, by its name, with the text of its definition. */
function namedFunctions(text) {
  const defs = new Map();
  FUNCTION_DECL.lastIndex = 0;
  for (let m = FUNCTION_DECL.exec(text); m; m = FUNCTION_DECL.exec(text)) {
    defs.set(m[1], (defs.get(m[1]) ?? '') + statementFrom(text, m.index));
  }
  CONST_DECL.lastIndex = 0;
  for (let m = CONST_DECL.exec(text); m; m = CONST_DECL.exec(text)) {
    defs.set(m[1], (defs.get(m[1]) ?? '') + statementFrom(text, m.index + m[0].length));
  }
  return defs;
}

const escapeName = (name) => name.replace(/[$]/g, '\\$');
const callOf = (name) => new RegExp(`(?<![\\w$.])${escapeName(name)}\\s*(?:\\?\\.)?\\(`);
const refCallOf = (name) =>
  new RegExp(`(?<![\\w$.])${escapeName(name)}\\.current\\s*(?:\\?\\.)?\\(`);

/**
 * Whether an effect raises a dialog itself, or through a function or a ref the file names. A name
 * raises when its definition calls a raiser or another name that does, so the walk runs until no
 * new name is found.
 */
function effectRaises(text) {
  const bodies = effectBodies(text);
  if (bodies.length === 0) return false;
  const defs = namedFunctions(text);
  const raisingNames = new Set();
  const raisingRefs = new Set();
  const reaches = (body) =>
    RAISER.test(body) ||
    [...raisingNames].some((name) => callOf(name).test(body)) ||
    [...raisingRefs].some((name) => refCallOf(name).test(body));
  for (let grew = true; grew;) {
    grew = false;
    for (const [name, def] of defs) {
      if (!raisingNames.has(name) && reaches(def)) {
        raisingNames.add(name);
        grew = true;
      }
    }
    for (const pattern of [REF_INIT, REF_ASSIGN]) {
      pattern.lastIndex = 0;
      for (let m = pattern.exec(text); m; m = pattern.exec(text)) {
        if (raisingNames.has(m[2]) && !raisingRefs.has(m[1])) {
          raisingRefs.add(m[1]);
          grew = true;
        }
      }
    }
  }
  return bodies.some(reaches);
}

const tree = treeView(ROOT, [relative(ROOT, SRC)]);
const raising = new Set();
const background = [];
for (const file of tree.files(
  SRC,
  (rel) => /\.tsx?$/.test(rel) && !rel.split('/').includes('node_modules')
)) {
  const rel = relative(ROOT, file).split('\\').join('/');
  if (EXEMPT.some((prefix) => rel.startsWith(prefix))) continue;
  const text = tree.text(file);
  if (!DIALOG_IMPORT.test(text)) continue;
  if (BACKGROUND.includes(rel)) background.push(rel);
  if (effectRaises(blanked(text))) raising.add(rel);
}

const baseline = JSON.parse(readFileSync(BASELINE_FILE, 'utf8'));
const unlisted = [...raising].filter((file) => !(file in baseline));
const stale = Object.keys(baseline).filter((file) => !raising.has(file));
const reasonless = Object.keys(baseline).filter(
  (file) => raising.has(file) && !String(baseline[file]).trim()
);

if (
  unlisted.length === 0 &&
  stale.length === 0 &&
  reasonless.length === 0 &&
  background.length === 0
) {
  console.log(
    `unprompted dialog guard: ${raising.size} files raise a dialog from an effect, all listed with a reason.`
  );
  process.exit(0);
}

if (unlisted.length > 0) {
  console.error(
    'A dialog raised from an effect. A warning the athlete did not ask for goes to the'
  );
  console.error('notification panel through postPanelNotice, never a dialog:\n');
  for (const file of unlisted) console.error(`  ${file}`);
}
if (background.length > 0) {
  console.error('\nA background module imports the dialog module. It runs with no screen open, so');
  console.error('it posts to the notification panel through postPanelNotice:\n');
  for (const file of background) console.error(`  ${file}`);
}
if (stale.length > 0) {
  console.error(
    '\nA baseline entry that is stale: its file raises no dialog from an effect. Delete'
  );
  console.error('the line from scripts/baselines/unprompted-dialog-baseline.json:\n');
  for (const file of stale) console.error(`  ${file}`);
}
if (reasonless.length > 0) {
  console.error('\nA baseline entry with no reason. Say which screen the athlete opened:\n');
  for (const file of reasonless) console.error(`  ${file}`);
}
process.exit(1);
