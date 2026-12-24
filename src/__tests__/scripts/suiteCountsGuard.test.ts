/**
 * Scenario: a change adds a tagged flow past the size the suite was cut to.
 *
 * Expected behaviour: the check fails naming the count and its ceiling, and passes at the ceiling.
 * The core Jest file count is printed and never refused, since the lane is held to a time budget.
 */

import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { gitFreeEnv } from '../__shared__/gitFixture';

const SCRIPT = join(__dirname, '../../../scripts/lint-suite-counts.mjs');
const roots: string[] = [];

const flow = (tag: string) => `appId: \${APP_ID}\ntags:\n  - ${tag}\n---\n- launchApp\n`;
const rustFile = (cases: string[]) => `#[cfg(test)]\nmod tests {\n${cases.join('\n')}\n}\n`;
const plainTest = (name: string) => `    #[test]\n    fn ${name}() {}\n`;
const vaultTest = (name: string) =>
  `    #[test]\n    #[cfg_attr(not(feature = "vault"), ignore = "vault")]\n    fn ${name}() {}\n`;

const DISK_SITES = `    fn a() { let _d = TempDir::new().unwrap(); }\n    fn b() { let _d = tempfile::tempdir().unwrap(); }\n`;

interface Fixture {
  flows: string[];
  diskSites?: string;
  rustCases: string[];
  jestFiles: string[];
}

/**
 * Runs the guard on a fixture tree. `ceilings` is written when given; `tree` reuses a tree an
 * earlier run built, so a later run sees the ceilings the earlier one lowered. `landing` runs the
 * guard as the landing gate does.
 */
function run(
  fixture: Fixture,
  ceilings: Record<string, number> | undefined,
  { landing = false, tree }: { landing?: boolean; tree?: string } = {}
) {
  const root = tree ?? mkdtempSync(join(tmpdir(), 'suite-counts-'));
  if (tree === undefined) {
    roots.push(root);
    execFileSync('git', ['init', '-q'], { cwd: root, env: gitFreeEnv() });
  }
  const scratch = mkdtempSync(join(tmpdir(), 'suite-counts-input-'));
  roots.push(scratch);
  const files: Record<string, string> = {
    'modules/veloqrs/rust/veloqrs/src/widgets.rs': rustFile(fixture.rustCases),
    'modules/veloqrs/rust/veloqrs/tests/disk.rs': fixture.diskSites ?? '',
    'modules/veloqrs/rust/tracematch/src/other.rs': DISK_SITES,
  };
  if (ceilings !== undefined) files['config/suite-ceilings.json'] = JSON.stringify(ceilings);
  fixture.flows.forEach((tag, i) => {
    files[`.maestro/flow-${i}.yaml`] = flow(tag);
  });
  for (const [rel, text] of Object.entries(files)) {
    mkdirSync(join(root, rel, '..'), { recursive: true });
    writeFileSync(join(root, rel), text);
  }
  execFileSync('git', ['add', '-A'], { cwd: root, env: gitFreeEnv() });
  const jestFile = join(scratch, 'jest.txt');
  writeFileSync(jestFile, fixture.jestFiles.join('\n'));
  try {
    const output = execFileSync('node', [SCRIPT, '--root', root, '--jest-files', jestFile], {
      encoding: 'utf8',
      env: { ...gitFreeEnv(), ...(landing ? { VELOQ_CEILINGS: 'lower' } : {}) },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    return { status: 0, output, root };
  } catch (error) {
    const e = error as { status: number; stdout?: string; stderr?: string };
    return { status: e.status, output: `${e.stdout ?? ''}${e.stderr ?? ''}`, root };
  }
}

afterAll(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
});

const AT_CEILING: Fixture = {
  flows: ['tier0', 'core', 'pack-map'],
  rustCases: [plainTest('adds_up'), plainTest('carries'), vaultTest('edge_of_range')],
  jestFiles: ['a.test.ts', 'b.test.ts'],
  diskSites: DISK_SITES,
};
const CEILINGS = { taggedFlows: 2, rustTempDirs: 2 };

it('passes every count at its ceiling, leaving vault tests and untagged flows out', () => {
  expect(run(AT_CEILING, CEILINGS).status).toBe(0);
});

it('fails one more tagged flow than its ceiling, naming both numbers', () => {
  const { status, output } = run(
    { ...AT_CEILING, flows: [...AT_CEILING.flows, 'tier2'] },
    CEILINGS
  );
  expect(status).toBe(1);
  expect(output).toContain('taggedFlows is 3, over its ceiling of 2.');
});

it('does not hold the guard or core Rust test counts', () => {
  const { status } = run(
    { ...AT_CEILING, rustCases: [...AT_CEILING.rustCases, plainTest('extra')] },
    CEILINGS
  );
  expect(status).toBe(0);
});

it('prints the core Jest file count and never refuses on it', () => {
  const { status, output } = run(
    { ...AT_CEILING, jestFiles: [...AT_CEILING.jestFiles, 'c.test.ts', 'd.test.ts'] },
    CEILINGS
  );
  expect(status).toBe(0);
  expect(output).toContain('coreJestFiles: 4');
});

it('refuses a ceiling a change has cut under, saying how far to lower it', () => {
  const { status, output } = run(AT_CEILING, { ...CEILINGS, taggedFlows: 5 });
  expect(status).toBe(1);
  expect(output).toContain('Lower the ceiling to 2.');
});

it('refuses a ceilings file with no integer for a count', () => {
  const { status, output } = run(AT_CEILING, { rustTempDirs: 2 });
  expect(status).toBe(1);
  expect(output).toContain('has no integer for taggedFlows');
});

it('fails one more veloqrs tempdir site than its ceiling, leaving other crates out', () => {
  const { status, output } = run(
    { ...AT_CEILING, diskSites: `${DISK_SITES}    fn c() { let _d = TempDir::new().unwrap(); }\n` },
    CEILINGS
  );
  expect(status).toBe(1);
  expect(output).toContain('rustTempDirs is 3, over its ceiling of 2.');
});

it('lowers a ceiling a landing finds under its count, and holds the lowered ceiling after', () => {
  const landed = run({ ...AT_CEILING, flows: ['core'] }, CEILINGS, { landing: true });
  expect(landed.status).toBe(0);
  const next = run(AT_CEILING, undefined, { landing: true, tree: landed.root });
  expect(next.status).toBe(1);
  expect(next.output).toContain('taggedFlows is 2, over its ceiling of 1.');
});

it('fails a landing count over its ceiling, and does not lower it', () => {
  const { status, output } = run(
    { ...AT_CEILING, flows: [...AT_CEILING.flows, 'tier2'] },
    CEILINGS,
    { landing: true }
  );
  expect(status).toBe(1);
  expect(output).toContain('taggedFlows is 3, over its ceiling of 2.');
});

it('refuses a tempdir ceiling a migration has cut under', () => {
  const { status, output } = run({ ...AT_CEILING, diskSites: '' }, CEILINGS);
  expect(status).toBe(1);
  expect(output).toContain('rustTempDirs is 0, under its ceiling of 2. Lower the ceiling to 0.');
});
