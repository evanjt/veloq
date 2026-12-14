#!/usr/bin/env node
// Rules over the whole test tree, judged from the tracked files.
//
// Two groups, selected with `--rules`, each its own entry in run-guards.mjs:
//
//   git    A test that shells out to git, or spawns a script in a file that does, passes the
//          environment `gitFreeEnv` builds. git exports GIT_DIR, GIT_INDEX_FILE and
//          GIT_WORK_TREE to a hook, and those beat `cwd`, so a fixture checkout's `git add -A`
//          wrote the repository's own index and a merge was left holding the fixture's two
//          files in place of 3,012. A test whose subject is a hostile environment writes
//          `inherits-git-env: deliberate` beside the call.
//   style  Four rules that keep the tree readable and the gates stable:
//          - a suite in the `app` project names no path under scripts/, config/, .husky/,
//            .github/ or .maestro/ (config/jest.tooling.js lists the tooling suites), except
//            a cross-language contract under src/__tests__/contracts/;
//          - a test mocks the engine binding through the shared stub, never its own object
//            literal;
//          - no test writes a fixture into the repository's src/ tree, which other gates scan
//            while a suite is running;
//          - a runGuard calls runScript (src/__tests__/__shared__/scriptFixture) rather than
//            spawning node or a shell itself, so how a guard's status and output are read lives in one place.
//
// Usage: node scripts/lint-test-tree.mjs [--rules git|style] [--root DIR]

import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { flag, guardRoot } from './lib/guardArgs.mjs';
import { refuseEmptyListing, treeSources } from './lib/indexedSources.mjs';
import { ceilingFailures, CEILINGS, readCeilings } from './lib/suiteCeilings.mjs';

const TESTS = 'src/__tests__/';
const HELPER = 'src/__tests__/__shared__/gitFixture.ts';
const CONTRACT_DIRECTORY = 'src/__tests__/contracts/';
// This guard's own suite writes the sources it judges as fixture text, which the rules would read
// as calls the suite itself makes.
const OWN_SUITE = 'src/__tests__/scripts/lintTestTree.vault.test.ts';

const SHELLS_OUT_TO_GIT = /\b(execFileSync|execSync|spawnSync|spawn|exec)\(\s*['"`]git['"`]/;
const SPAWNS_A_CHILD = /\b(execFileSync|execSync|spawnSync|spawn)\(|(?<![.\w$])exec\(/;
const DELIBERATE = 'inherits-git-env: deliberate';
const RUN_GUARD_DEFINITION = /^\s*(?:export\s+)?function\s+runGuard\w*\s*\(/;
const SPAWNS_NODE = /\b(?:execFileSync|spawnSync)\(\s*(?:['"](?:node|sh)['"]|process\.execPath\b)/;
const REPO_SRC_PATH = /join\(\s*(?:process\.cwd\(\)|ROOT|__dirname)\s*,\s*['"`]src/;
const CREATES_A_FILE = /\b(?:writeFileSync|appendFileSync|copyFileSync|cpSync|mkdirSync)\s*\(/;

/** Whether a file's fixtures are checkouts, whether it reaches git itself or through the helper. */
export const touchesGit = (source) =>
  SHELLS_OUT_TO_GIT.test(source) || source.includes('__shared__/gitFixture');

/**
 * Whether the text at `index` on `line` sits inside a string literal opened earlier on the same
 * line. A test's fixture holds the call it describes as text, and text is not a call.
 */
function insideString(line, index) {
  let quote = null;
  for (let i = 0; i < index; i++) {
    const c = line[i];
    if (quote === null) {
      if (c === "'" || c === '"' || c === '`') quote = c;
    } else if (c === '\\') {
      i++;
    } else if (c === quote) {
      quote = null;
    }
  }
  return quote !== null;
}

/** Whether `line` has a match of `pattern` that is code, not text inside a string. */
function hasCodeMatch(line, pattern) {
  for (const match of line.matchAll(new RegExp(pattern.source, 'g'))) {
    if (!insideString(line, match.index)) return true;
  }
  return false;
}

/** The lines that call git without building their environment from `gitFreeEnv`. */
export function unsafeGitCalls(source) {
  const lines = source.split('\n');
  const found = [];
  for (const [index, line] of lines.entries()) {
    if (!hasCodeMatch(line, SHELLS_OUT_TO_GIT)) continue;
    if (
      lines
        .slice(index, index + 6)
        .join('\n')
        .includes('gitFreeEnv')
    )
      continue;
    found.push(line.trim());
  }
  return found;
}

/** The lines that spawn a child without `gitFreeEnv`, unless the test marks it deliberate. */
export function unsafeChildSpawns(source) {
  const lines = source.split('\n');
  const found = [];
  for (const [index, line] of lines.entries()) {
    if (!hasCodeMatch(line, SPAWNS_A_CHILD)) continue;
    if (
      lines
        .slice(index, index + 8)
        .join('\n')
        .includes('gitFreeEnv')
    )
      continue;
    const around = lines.slice(Math.max(0, index - 5), index + 8).join('\n');
    if (around.includes(DELIBERATE)) continue;
    found.push(line.trim());
  }
  return found;
}

/** The index of the parenthesis closing the call opened at `open`, past strings and comments. */
function closingParen(source, open) {
  let depth = 0;
  for (let i = open; i < source.length; i++) {
    const c = source[i];
    if (c === "'" || c === '"' || c === '`') {
      for (i++; i < source.length && source[i] !== c; i++) {
        if (source[i] === '\\') i++;
      }
    } else if (c === '/' && source[i + 1] === '/') {
      const end = source.indexOf('\n', i);
      if (end < 0) return source.length;
      i = end;
    } else if (c === '/' && source[i + 1] === '*') {
      const end = source.indexOf('*/', i + 2);
      if (end < 0) return source.length;
      i = end + 1;
    } else if (c === '(') {
      depth++;
    } else if (c === ')' && --depth === 0) {
      return i;
    }
  }
  return source.length;
}

/** The factory text of every `jest.mock('veloqrs', ...)` in one source. */
export function engineMockFactories(source) {
  return [...source.matchAll(/jest\.mock\(\s*'veloqrs'\s*,\s*\(\)\s*=>/g)].map((match) => {
    const open = match.index + match[0].indexOf('(');
    return source.slice(open, closingParen(source, open));
  });
}

/**
 * The line numbers of the lines that spawn node inside a `runGuard` helper, from its declaration
 * to the brace that closes its body.
 */
export function localGuardSpawns(source) {
  const found = [];
  let inBody = false;
  let depth = 0;
  for (const [index, line] of source.split('\n').entries()) {
    if (!inBody && RUN_GUARD_DEFINITION.test(line)) {
      inBody = true;
      depth = 0;
    }
    if (!inBody) continue;
    if (hasCodeMatch(line, SPAWNS_NODE)) found.push(index + 1);
    for (const c of line) {
      if (c === '{') depth++;
      if (c === '}') depth--;
    }
    if (depth <= 0 && line.includes('}')) inBody = false;
  }
  return found;
}

/** Whether a test builds a path into the repository's `src/` and creates a file. */
export const writesIntoTheTree = (source) =>
  REPO_SRC_PATH.test(source) && CREATES_A_FILE.test(source);

const withoutComments = (source) =>
  source.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

/**
 * Direct git calls are refused outright. A spawn without `gitFreeEnv` in a file that uses git is
 * held at the ceiling `gitEnvSpawns` in config/suite-ceilings.json, which only falls: the tree
 * already carried spawns of this kind when the rule was written.
 */
function gitFailures(tests, ceiling) {
  const failures = [];
  const spawns = [];
  for (const [path, source] of tests) {
    if (path === HELPER || path === OWN_SUITE) continue;
    for (const call of unsafeGitCalls(source)) {
      failures.push(
        `${path}: ${call}\n  Pass an env built from gitFreeEnv (src/__tests__/__shared__/gitFixture).`
      );
    }
    if (!touchesGit(source)) continue;
    for (const call of unsafeChildSpawns(source)) spawns.push(`${path}: ${call}`);
  }
  failures.push(
    ...ceilingFailures(
      { gitEnvSpawns: ceiling },
      { gitEnvSpawns: spawns.length },
      {
        gitEnvSpawns: [
          `A child of a test that uses git reads git too: pass gitFreeEnv, or write "${DELIBERATE}" beside a call whose subject is the environment.`,
          ...spawns,
        ],
      }
    )
  );
  return failures;
}

function styleFailures(tests, config) {
  const failures = [];
  const { toolingDirectories, toolingSuites, namesToolingDirectory } = config;
  const isApp = (path) =>
    !/\.(vault|dom|browser)\.test\.tsx?$/.test(path) &&
    !toolingDirectories.some((dir) => path.startsWith(dir)) &&
    !toolingSuites.includes(path);
  for (const [path, source] of tests) {
    if (path === OWN_SUITE) continue;
    if (
      /\.test\.tsx?$/.test(path) &&
      isApp(path) &&
      !path.startsWith(CONTRACT_DIRECTORY) &&
      namesToolingDirectory(withoutComments(source))
    ) {
      failures.push(
        `${path} names a tooling path but runs in the app project. List it in config/jest.tooling.js or move it to src/__tests__/scripts/.`
      );
    }
    for (const factory of engineMockFactories(source)) {
      if (!factory.includes('veloqrsStub')) {
        failures.push(
          `${path} mocks veloqrs with its own object. Use src/__tests__/__shared__/veloqrsStub and override the one method.`
        );
      }
    }
    if (writesIntoTheTree(source)) {
      failures.push(
        `${path} builds a fixture path under src/. Make the fixture under os.tmpdir() so the gates that scan the tree never see it half-written.`
      );
    }
    for (const line of localGuardSpawns(source)) {
      failures.push(
        `${path}:${line} spawns a process inside a runGuard. Call runScript or runCommand from src/__tests__/__shared__/scriptFixture, which reads the guard's status and output.`
      );
    }
  }
  return failures;
}

/** The failures of the rule group over `tests`, a map of path to source. */
export function judge(rules, tests, config, gitEnvSpawns = 0) {
  return rules === 'git' ? gitFailures(tests, gitEnvSpawns) : styleFailures(tests, config);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const rules = flag('--rules') ?? 'style';
  if (rules !== 'git' && rules !== 'style') {
    console.error('--rules is git or style');
    process.exit(2);
  }
  const root = guardRoot(import.meta.url);
  const sources = treeSources(root, [TESTS.replace(/\/$/, '')]);
  refuseEmptyListing(sources, 'lint-test-tree');
  const tests = new Map(
    [...sources]
      .filter(([path]) => /\.tsx?$/.test(path))
      .map(([path, bytes]) => [path, bytes.toString('utf8')])
  );
  const here = join(dirname(fileURLToPath(import.meta.url)), '..');
  const config = createRequire(import.meta.url)(join(here, 'config/jest.tooling.js'));
  let gitEnvSpawns = 0;
  if (rules === 'git') {
    gitEnvSpawns = readCeilings(root)?.gitEnvSpawns;
    if (!Number.isInteger(gitEnvSpawns)) {
      console.error(
        `${CEILINGS} has no integer for gitEnvSpawns, so the spawn count has no ceiling.`
      );
      process.exit(1);
    }
  }
  const failures = judge(rules, tests, config, gitEnvSpawns);
  if (failures.length > 0) {
    console.error(failures.join('\n'));
    process.exit(1);
  }
}
