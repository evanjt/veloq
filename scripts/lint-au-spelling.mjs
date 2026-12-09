#!/usr/bin/env node
// style.md is Australian English, and the veloqrs crate carried both forms at
// once: `normalize_features` beside `normalised`, `materialized` beside
// `ensure_visit_count_denormalisation`. A grep for one form then misses the
// other, which is how the pair survived three readings. The tracematch
// submodule is the same engine and is read the same way, and so is the
// TypeScript beside it, where `normalizeTrackPoints` sat on the line that
// declared `NormalisedPoint`.
//
// EXEMPT holds the words that are not ours to spell. They fall into four
// groups and each needs a reason, not just an entry.

import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { gitFreeEnv, indexedSources, refuseEmptyListing } from './lib/indexedSources.mjs';

const ROOT = 'modules/veloqrs/rust/veloqrs/src';

// A gitlink in the veloq index, so the superproject holds no blobs under it.
// Its Rust is listed and read out of the submodule's own index.
const TRACEMATCH = 'modules/veloqrs/rust/tracematch';
const TRACEMATCH_SOURCES = 'src';

// The two English locale files. Every user-facing string in the app is here,
// and `Reanalyze sections` shipped to en-AU because nothing outside the crate
// was ever scanned. Only the values are read: a key is a shared identifier
// across all seventeen locales and renaming one is not a spelling change.
const LOCALES = ['src/i18n/locales/en-AU.json', 'src/i18n/locales/en-GB.json'];

// The TypeScript this project writes. Generated bindings and generated data
// tables are written by a tool, not by us.
const TS_ROOTS = ['src', 'modules/veloqrs/src', 'scripts'];
const TS_GENERATED_DIR = 'modules/veloqrs/src/generated/';

// American -> Australian, for words this project invented.
const BANNED = [
  ['normaliz', 'normalis'],
  ['materializ', 'materialis'],
  ['optimiz', 'optimis'],
  ['initializ', 'initialis'],
  ['rasteriz', 'rasteris'],
  ['recogniz', 'recognis'],
  ['behavior', 'behaviour'],
  ['color', 'colour'],
  ['analyz', 'analys'],
];

// Not ours to spell. Each entry is matched case-insensitively as a substring.
const EXEMPT = [
  // serde derives and its trait names.
  'serialize',
  'deserialize',
  'serialization',
  // HTTP, the header and the status are spelled by the RFC.
  'authorization',
  'unauthorized',
  // The UniFFI surface. A rename here is a breaking change for the generated
  // TypeScript, so it belongs to the FFI rename, not to spelling.
  'notinitialized',
  'is_initialized',
  // android_logger's own error variant, quoted in a comment.
  'alreadyinitialized',
  // The unicode-normalization crate's name and its trait.
  'unicode-normalization',
  'unicode_normalization',
  'unicodenormalization',
  // The tracematch submodule's own module path.
  'sections::optimized',
  // A phase token that crosses the FFI as data and is keyed on in
  // TypeScript at features/routes/lib/detectionProgress.ts.
  '"analyzing"',
  // intervals.icu's key for when it last analysed an activity, carried in the
  // interval body the bulk activities answer is split into.
  '"analyzed"',
  // A key of the local heart rate zones setting, which an older build wrote
  // and the activity max HR resolver in persistence/screens.rs reads back.
  '"color"',
  // A key of the widget snapshot JSON, which the Kotlin and Swift widgets
  // already shipped read by that name, so a rename strands every placed widget.
  '"colorkey"',
  // A property of the section and portion features the overlay hands the map,
  // which the map layer expressions in TypeScript read by that name.
  'colorindex',
  // rusqlite's transaction mode enum.
  'transactionbehavior',
  // The png crate's encoder method and its colour type enum.
  'set_color',
  'png::colortype',
  // quick_xml's attribute method, which resolves entities.
  '.normalized_value(',
];

// Not ours to spell, in TypeScript only. `color` is not banned there at all:
// every style key and component prop is spelled that way. The rest are vendor,
// platform and UniFFI names, matched case-insensitively as substrings.
const TS_EXEMPT = [
  // The UniFFI engine method, which EngineClient mirrors, and the flag i18next
  // exposes. A store's own `isInitialized` flag is ours and is not matched.
  'isinitialized()',
  'isinitialized: () =>',
  // The same mirror as a key of the unreached EngineClient method list, whose
  // values are reasons. A store's flag holds a boolean and is not matched.
  "isinitialized: '",
  'i18n.isinitialized',
  "i18n, 'isinitialized'",
  // The UniFFI free function `initialize`, called once before the engine is
  // created, and the test mocks of the generated module that carry it.
  'generated.default.initialize',
  'mockgenerated.initialize',
  'default: { initialize:',
  'initialize: jest.fn()',
  'initialize: () => {',
  // react-native-health-connect's own call that opens its client.
  'healthconnect.initialize()',
  // The name uniffi-bindgen generates for the contract check, quoted in a comment.
  'uniffiensureinitialized',
  // expo-notifications' handler result type.
  'notificationbehavior',
  // React Native's KeyboardAvoidingView prop.
  'behavior={',
  // Testing Library's text-match option.
  'normalizer:',
  // React Native's ScrollView prop.
  'contentinsetadjustmentbehavior',
  // The Android intent action that opens the battery optimisation settings.
  'ignore_battery_optimization_settings',
  // Node's path normalisation.
  'posix.normalize',
  "normalize, resolve, sep } from 'node:path'",
  'normalize(join(',
  // intervals.icu's webhook event type.
  'activity_analyzed',
  // The phase token TypeScript keys on, single quoted as it is in TypeScript.
  "'analyzing'",
  // The scale name the engine parses and returns as data.
  "'optimized'",
  '"optimized"',
  // Locale keys, shared by all seventeen locale files, so renaming one is a
  // translation change and not a spelling change.
  'analyzingroutes',
  'reanalyzesections',
  'reanalyzewarning',
];

// Exempt patterns that depend on case, which the lowercased substring lists above
// cannot tell apart: `.initializer` against `.initializeRange`. They are applied
// to the line as written.
const TS_EXEMPT_PATTERNS = [
  // The TypeScript compiler API's property on a variable declaration or an
  // assignment, read by the scripts that parse source.
  /\.initializer\b/g,
  // The phase token as the key of a table, unquoted.
  /^\s*analyzing:/g,
];

// Tests of the guards themselves, whose fixtures are the American spelling on
// purpose: a guard test needs a line that fails.
const TS_FIXTURE_FILES = [
  'src/__tests__/bugs/auSpellingLintExitCode.vault.test.ts',
  'src/__tests__/bugs/guardsReadTheIndex.vault.test.ts',
  'src/__tests__/bugs/lintGuardGitEnv.vault.test.ts',
  'src/__tests__/i18n/enUsRegister.vault.test.ts',
];

// Left as spelled, in the tracematch submodule only. `ScaleName::Optimized`
// is a public variant whose snake_case name is also the string the scale
// parser accepts and `as_str` returns, and `sections::optimized` is a public
// module. A rename of either changes tracematch's public API, so it is not a
// spelling change.
const TRACEMATCH_EXEMPT = [
  'pub mod optimized',
  'optimized::',
  'scalename::optimized',
  '"optimized"',
];

// The variant's declaration, alone on its line.
const TRACEMATCH_EXEMPT_LINES = [/^\s*optimized,\s*$/];

// The crate's allowlist is not this one. `"analyzing"` is a phase token that
// crosses the FFI as data, and a string an athlete reads is never that.
const LOCALE_EXEMPT = [];

const rootFlag = process.argv.indexOf('--root');
const root = rootFlag === -1 ? process.cwd() : process.argv[rootFlag + 1];

// Out of the index and not off the disk: this runs in the one checkout every
// worktree merges through, so a working copy here is whatever session has a
// file open rather than what anyone is committing.
const INDEXED = indexedSources(root);
refuseEmptyListing(INDEXED, 'Spelling guard');

const TRACEMATCH_INDEXED = tracematchSources(root);

function sources() {
  const own = [...INDEXED.keys()].filter(
    (file) => (file.startsWith(ROOT) && file.endsWith('.rs')) || isTypeScript(file)
  );
  return [...own, ...TRACEMATCH_INDEXED.keys()];
}

/** The indexed text of one path, or null when the index does not hold it. */
function indexedText(file) {
  const bytes = INDEXED.get(file) ?? TRACEMATCH_INDEXED.get(file);
  return bytes === undefined ? null : bytes.toString('utf8');
}

function isTypeScript(file) {
  if (!/\.tsx?$/.test(file) || file.endsWith('.generated.ts')) return false;
  if (file.startsWith(TS_GENERATED_DIR) || TS_FIXTURE_FILES.includes(file)) return false;
  return TS_ROOTS.some((dir) => file.startsWith(`${dir}/`));
}

function withoutExempt(line, kind) {
  let rest = line;
  if (kind === 'typescript') {
    for (const pattern of TS_EXEMPT_PATTERNS) rest = rest.replace(pattern, ' ');
  }
  rest = rest.toLowerCase();
  if (kind === 'tracematch' && TRACEMATCH_EXEMPT_LINES.some((pattern) => pattern.test(rest))) {
    return ' ';
  }
  const exempt =
    kind === 'tracematch'
      ? [...EXEMPT, ...TRACEMATCH_EXEMPT]
      : kind === 'typescript'
        ? [...EXEMPT, ...TS_EXEMPT]
        : EXEMPT;
  for (const word of exempt) {
    rest = rest.split(word).join(' ');
  }
  return rest;
}

/** Whether the veloq index records a gitlink at the submodule's path. */
function submoduleIsPinned(root) {
  const out = execFileSync('git', ['ls-files', '-s', '--', TRACEMATCH], {
    cwd: root,
    env: gitFreeEnv(),
    stdio: ['ignore', 'pipe', 'ignore'],
  }).toString('utf8');
  return out.split('\n').some((line) => line.startsWith('160000 '));
}

/**
 * The submodule's Rust, keyed by its path in the veloq tree, out of the
 * submodule's own index.
 *
 * A checkout with no gitlink at the path has no submodule to read, which is a
 * fixture or a fork. A gitlink with no repository behind it is an
 * uninitialised submodule: that is refused rather than read as clean, since a
 * guard that skipped it would pass on a tree it never saw.
 */
function tracematchSources(root) {
  if (!submoduleIsPinned(root)) return new Map();
  if (!existsSync(join(root, TRACEMATCH, '.git'))) {
    console.error(`Spelling guard: ${TRACEMATCH} is in the index but not checked out, so its`);
    console.error(
      'prose was not read. Run `git submodule update --init`, or clone it at the pinned sha.'
    );
    process.exit(1);
  }
  const inner = indexedSources(join(root, TRACEMATCH), [TRACEMATCH_SOURCES]);
  const found = new Map();
  for (const [file, bytes] of inner) {
    if (file.endsWith('.rs')) found.set(`${TRACEMATCH}/${file}`, bytes);
  }
  return found;
}

function offences(text, exempt) {
  let rest = text.toLowerCase();
  for (const word of exempt) rest = rest.split(word).join(' ');
  for (const [bad, good] of BANNED) {
    if (rest.includes(bad)) return [bad, good];
  }
  return null;
}

function localeFailures(root) {
  const found = [];
  for (const file of LOCALES) {
    const raw = indexedText(file);
    if (raw === null) continue;
    let parsed;
    try {
      parsed = JSON.parse(raw);
    } catch {
      continue;
    }
    const walk = (node, path) => {
      for (const [key, value] of Object.entries(node)) {
        if (typeof value === 'string') {
          const hit = offences(value, LOCALE_EXEMPT);
          if (hit) found.push(`${file}  ${path}${key}  ${hit[0]} -> ${hit[1]}  ${value}`);
        } else if (value && typeof value === 'object') {
          walk(value, `${path}${key}.`);
        }
      }
    };
    walk(parsed, '');
  }
  return found;
}

const failures = [];
for (const file of sources()) {
  const text = indexedText(file);
  if (text === null) continue;
  const kind = TRACEMATCH_INDEXED.has(file)
    ? 'tracematch'
    : isTypeScript(file)
      ? 'typescript'
      : 'crate';
  const banned = kind === 'typescript' ? BANNED.filter(([bad]) => bad !== 'color') : BANNED;
  text.split('\n').forEach((line, i) => {
    const rest = withoutExempt(line, kind);
    for (const [bad, good] of banned) {
      if (rest.includes(bad)) {
        failures.push(`${file}:${i + 1}  ${bad} -> ${good}  ${line.trim()}`);
        break;
      }
    }
  });
}

failures.push(...localeFailures(root));

if (failures.length > 0) {
  console.error(`style.md is Australian English. ${failures.length} lines are not.`);
  console.error('Add a word to EXEMPT only when it is not ours to spell, with the reason.\n');
  for (const f of failures) console.error(`  ${f}`);
  process.exit(1);
}

console.log(
  'Spelling guard: the crate, tracematch, the TypeScript and the English locales are Australian English throughout.'
);
