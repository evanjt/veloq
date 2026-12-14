// Fails when a Maestro flow is not valid YAML or names a command Maestro lacks,
// and when a helper flow nothing reaches.
//
// Maestro reads every file under .maestro before it runs the first flow, so one
// that does not parse, or uses a command it does not know, stops the whole suite
// on both platforms with no flow named.
// The E2E gate only runs after a push to main, which is a week away from the
// commit that broke it when pushes are that far apart.
//
// A helper under .maestro/helpers is reached when a flow runs it with runFlow,
// or a script or workflow under scripts/ or .github/ names it by path. Nothing
// reports a helper that no flow runs, so one left behind by a removed flow goes
// on being parsed and maintained with no reader.

import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, posix, relative, resolve, sep } from 'node:path';

import { loadAll } from 'js-yaml';

import { treeView } from './lib/indexedSources.mjs';
import { resolveAppId } from './lib/maestro-app-id.mjs';

const { IDENTITIES } = createRequire(import.meta.url)('./lib/app-identity.js');

// Commands of the pinned Maestro CLI. Extend it when the pin moves.
const COMMANDS = new Set([
  'addMedia',
  'assertNoDefectsWithAI',
  'assertNotVisible',
  'assertScreenshot',
  'assertTrue',
  'assertVisible',
  'assertWithAI',
  'back',
  'clearKeychain',
  'clearState',
  'copyTextFrom',
  'doubleTapOn',
  'eraseText',
  'evalScript',
  'extendedWaitUntil',
  'extractTextWithAI',
  'hideKeyboard',
  'inputRandomEmail',
  'inputRandomNumber',
  'inputRandomPersonName',
  'inputRandomText',
  'inputText',
  'killApp',
  'launchApp',
  'longPressOn',
  'openBrowser',
  'openLink',
  'pasteText',
  'pressKey',
  'repeat',
  'retry',
  'runFlow',
  'runScript',
  'scroll',
  'scrollUntilVisible',
  'setAirplaneMode',
  'setLocation',
  'setOrientation',
  'setPermissions',
  'startRecording',
  'stopApp',
  'stopRecording',
  'swipe',
  'takeScreenshot',
  'tapOn',
  'toggleAirplaneMode',
  'travel',
  'waitForAnimationToEnd',
]);

// Commands Maestro runs only on Android. On iOS one aborts the run, and with it the
// gate's record, so a flow the iOS gate selects may use one only inside a
// `runFlow` conditioned on `platform: Android`.
const ANDROID_ONLY = new Set(['setAirplaneMode', 'toggleAirplaneMode']);

// The tags scripts/ios-gate-remote.sh passes to --include-tags.
const IOS_GATE_TAGS = new Set(['tier0', 'pack-map', 'pack-nav']);

export function androidOnlyCommands(docs) {
  const found = [];
  const walk = (list) => {
    for (const item of list ?? []) {
      const entries = typeof item === 'string' ? [[item, null]] : Object.entries(item ?? {});
      for (const [name, args] of entries) {
        if (ANDROID_ONLY.has(name)) found.push(name);
        if (args && Array.isArray(args.commands) && args.when?.platform !== 'Android') {
          walk(args.commands);
        }
      }
    }
  };
  const body = docs[docs.length - 1];
  if (Array.isArray(body)) walk(body);
  return found;
}

export function selectedByIosGate(docs) {
  const tags = docs.length > 1 ? docs[0]?.tags : null;
  return Array.isArray(tags) && tags.some((tag) => IOS_GATE_TAGS.has(tag));
}

// A tier4 sweep selects by tag and passes the run only APP_ID, so a flow it
// selects cannot read any other environment variable.
const SWEEP_TAG = 'tier4';
const SWEEP_ENV = new Set(['APP_ID']);

export function selectedBySweep(docs) {
  const tags = docs.length > 1 ? docs[0]?.tags : null;
  return Array.isArray(tags) && tags.includes(SWEEP_TAG);
}

export function unpassedEnv(text) {
  const names = new Set();
  for (const [, name] of text.matchAll(/\$\{([A-Z][A-Z0-9_]*)\b/g)) {
    if (!SWEEP_ENV.has(name)) names.add(name);
  }
  return [...names];
}

/**
 * A flow takes its application id from APP_ID, so one flow drives the build
 * that ships in the E2E gate and the development build on a workstation. A
 * header that resolves to the same id under both identities spells it itself.
 */
export function fixedAppId(text) {
  const under = Object.values(IDENTITIES).map(({ appId }) => resolveAppId(text, { APP_ID: appId }));
  return under[0] !== null && under.every((id) => id === under[0]) ? under[0] : null;
}

const HELPER_DIR = '.maestro/helpers/';

/** The files a flow's documents run with runFlow, as the flow writes them. */
export function runFlowTargets(docs) {
  const found = [];
  const walk = (list) => {
    for (const item of list ?? []) {
      if (!item || typeof item !== 'object') continue;
      for (const [name, args] of Object.entries(item)) {
        if (name === 'runFlow') {
          const file = typeof args === 'string' ? args : args?.file;
          if (typeof file === 'string') found.push(file);
        }
        if (args && Array.isArray(args.commands)) walk(args.commands);
      }
    }
  };
  for (const doc of docs ?? []) {
    if (Array.isArray(doc)) walk(doc);
    else if (doc && typeof doc === 'object') {
      walk(doc.onFlowStart);
      walk(doc.onFlowComplete);
    }
  }
  return found;
}

const escapeRegExp = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * The helpers under `.maestro/helpers` that nothing reaches. `flows` maps each
 * flow's path relative to the root, with `/` separators, to its parsed documents,
 * or `null` when it did not parse. A flow outside the helpers directory is a
 * root, as is a helper a script or workflow names in `texts`. A runFlow target
 * is resolved against the directory of the flow that names it, and a helper
 * that only an unreached helper runs is unreached too.
 */
export function unreachedHelpers(flows, texts) {
  const isHelper = (rel) => rel.startsWith(HELPER_DIR);
  const named = (rel) => {
    const short = rel.slice(HELPER_DIR.length);
    const pattern = new RegExp(`(?<![\\w.-])helpers/${escapeRegExp(short)}(?![\\w.-])`);
    return texts.some((text) => pattern.test(text));
  };

  const reached = new Set();
  const queue = [];
  const reach = (rel) => {
    if (reached.has(rel)) return;
    reached.add(rel);
    queue.push(rel);
  };
  for (const rel of flows.keys()) {
    if (!isHelper(rel) || named(rel)) reach(rel);
  }
  while (queue.length > 0) {
    const rel = queue.pop();
    for (const target of runFlowTargets(flows.get(rel))) {
      const next = posix.normalize(posix.join(posix.dirname(rel), target));
      if (flows.has(next)) reach(next);
    }
  }
  return [...flows.keys()].filter((rel) => isHelper(rel) && !reached.has(rel)).sort();
}

const PACK_NAME = /(?<![\w-])pack-[a-z]+(?:-[a-z]+)*/g;

/**
 * The packs a script or workflow selects that no flow carries. `docs` is every
 * parsed flow's documents, and `texts` the package scripts and workflows that
 * name packs. A pack nothing carries selects no flow, and Maestro passes that
 * run without saying so.
 */
export function unservedPacks(flowDocs, texts) {
  const carried = new Set();
  for (const docs of flowDocs) {
    const tags = docs && docs.length > 1 ? docs[0]?.tags : null;
    for (const tag of Array.isArray(tags) ? tags : []) carried.add(tag);
  }
  const named = new Set();
  for (const text of texts) {
    for (const [name] of text.matchAll(PACK_NAME)) named.add(name);
  }
  return [...named].filter((name) => !carried.has(name)).sort();
}

export function unknownCommands(docs) {
  const found = [];
  const walk = (list) => {
    for (const item of list ?? []) {
      if (typeof item === 'string') {
        if (!COMMANDS.has(item)) found.push(item);
      } else if (item && typeof item === 'object') {
        for (const [name, args] of Object.entries(item)) {
          if (!COMMANDS.has(name)) found.push(name);
          if (args && Array.isArray(args.commands)) walk(args.commands);
        }
      }
    }
  };
  const body = docs[docs.length - 1];
  if (Array.isArray(body)) walk(body);
  return found;
}

const rootArg = process.argv.indexOf('--root');
const root = resolve(rootArg < 0 ? '.' : process.argv[rootArg + 1]);
const tree = treeView(root, ['.maestro', 'scripts', '.github', 'package.json']);
const relOf = (file) => relative(root, file).split(sep).join('/');
const isYaml = (rel) => /\.ya?ml$/.test(rel);

const flows = tree.files(join(root, '.maestro'), isYaml);
if (flows.length === 0) {
  console.error('check-maestro-flows: no YAML files under .maestro, so nothing was checked');
  process.exit(1);
}

// Every flow a runFlow can reach, parsed or not: a flow that does not parse
// still roots the helpers it names, so they are not reported as unreached.
const parsed = new Map();
const failures = [];
for (const file of flows) {
  parsed.set(relOf(file), null);
  try {
    const docs = loadAll(tree.text(file));
    parsed.set(relOf(file), docs);
    for (const name of unknownCommands(docs)) {
      failures.push(`${relative(root, file)}: Maestro has no command ${name}`);
    }
    const fixed = fixedAppId(tree.text(file));
    if (fixed !== null) {
      failures.push(
        `${relative(root, file)}: appId is ${fixed}, and a flow takes it from \${APP_ID}`
      );
    }
    if (selectedByIosGate(docs)) {
      for (const name of androidOnlyCommands(docs)) {
        failures.push(
          `${relative(root, file)}: ${name} is Android-only, and the iOS gate selects this flow`
        );
      }
    }
    if (selectedBySweep(docs)) {
      for (const name of unpassedEnv(tree.text(file))) {
        failures.push(
          `${relative(root, file)}: reads ${name}, which the screenshot sweep does not pass`
        );
      }
    }
  } catch (error) {
    failures.push(`${relative(root, file)}: ${error.message.split('\n')[0]}`);
  }
}

// YAML under scripts/ may run a flow, so it counts as a caller. A parse error
// there is not reported, because that YAML is not a Maestro flow.
for (const file of tree.files(join(root, 'scripts'), isYaml)) {
  try {
    parsed.set(relOf(file), loadAll(tree.text(file)));
  } catch {
    parsed.set(relOf(file), null);
  }
}
const texts = [...tree.files(join(root, 'scripts')), ...tree.files(join(root, '.github'))].map(
  (file) => tree.text(file) ?? ''
);
const unreached = unreachedHelpers(parsed, texts);
// The pack names are read off the disk, so a gate that carries a change in
// without staging it judges the same package.json and workflows the change
// writes.
const diskText = (file) => {
  try {
    return readFileSync(file, 'utf8');
  } catch {
    return '';
  }
};
const packTexts = [
  diskText(join(root, 'package.json')),
  ...tree.files(join(root, '.github')).map(diskText),
];
const unserved = unservedPacks(
  flows.map((file) => parsed.get(relOf(file))),
  packTexts
);

if (failures.length > 0) {
  console.error(`check-maestro-flows: ${failures.length} flow file(s) do not parse:`);
  for (const failure of failures) console.error(`  ${failure}`);
}
if (unreached.length > 0) {
  console.error(`check-maestro-flows: ${unreached.length} helper file(s) nothing reaches:`);
  for (const rel of unreached) {
    console.error(`  ${rel}: no flow runs it, and no script or workflow names it`);
  }
}
if (unserved.length > 0) {
  console.error(`check-maestro-flows: ${unserved.length} pack(s) no flow carries:`);
  for (const name of unserved) {
    console.error(`  ${name}: named in package.json or a workflow, and no flow is tagged with it`);
  }
}
if (failures.length > 0 || unreached.length > 0 || unserved.length > 0) process.exit(1);
console.log(`check-maestro-flows: ${flows.length} flow files parse`);
