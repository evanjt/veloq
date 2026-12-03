/**
 * Scenario: vault tests run only under VELOQ_VAULT=1 or `--features vault`, which no landing lane
 * set, so a landing that broke one stayed red until the nightly coverage run.
 * Expected behaviour: `scripts/land-gate.sh --list-lanes BASE` names a Jest vault lane when the
 * landing touches app source and a Rust vault lane, scoped to the touched modules and test
 * binaries, when it touches the engine. A landing touching neither plans neither.
 */

import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';

import { gitFreeEnv, runGit } from '../__shared__/gitFixture';

const ROOT = resolve(__dirname, '../../..');
const roots: string[] = [];

afterAll(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
});

const ENGINE = 'modules/veloqrs/rust/veloqrs';
const TRANSLATIONS_TEST = 'src/__tests__/i18n/translations.test.ts';

function write(root: string, path: string, text: string): void {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), text);
}

function fixture(): { root: string; base: string } {
  const root = mkdtempSync(join(tmpdir(), 'land-gate-vault-'));
  roots.push(root);
  mkdirSync(join(root, 'scripts'));
  cpSync(join(ROOT, 'scripts/land-gate.sh'), join(root, 'scripts/land-gate.sh'));
  cpSync(join(ROOT, 'scripts/bounded-step.sh'), join(root, 'scripts/bounded-step.sh'));
  write(root, `${ENGINE}/src/lib.rs`, 'pub fn one() {}\n');
  write(root, `${ENGINE}/src/routes/mod.rs`, 'pub fn route() {}\n');
  write(root, `${ENGINE}/tests/journal_mode.rs`, 'fn t() {}\n');
  write(root, `${ENGINE}/tests/helper_only.rs`, 'fn t() {}\n');
  write(root, `${ENGINE}/tests/grouped/main.rs`, 'mod part;\n');
  write(root, `${ENGINE}/tests/grouped/part.rs`, 'fn t() {}\n');
  write(
    root,
    `${ENGINE}/Cargo.toml`,
    [
      '[package]',
      'name = "veloqrs"',
      'autotests = false',
      '',
      '[[test]]',
      'name = "journal_mode"',
      'path = "tests/journal_mode.rs"',
      '',
      '[[test]]',
      'name = "grouped"',
      'path = "tests/grouped/main.rs"',
      '',
    ].join('\n')
  );
  write(root, 'src/feature.ts', 'export const feature = 1;\n');
  write(root, 'README.txt', 'one\n');
  write(root, 'src/i18n/locales/en-GB.json', '{"a":"one"}\n');
  write(root, TRANSLATIONS_TEST, 'export {};\n');
  runGit(['init', '-q', '-b', 'main'], root);
  runGit(['add', '-A'], root);
  runGit(['commit', '-q', '-m', 'Base'], root);
  const base = runGit(['rev-parse', 'HEAD'], root).trim();
  runGit(['checkout', '-q', '-b', 'landing'], root);
  return { root, base };
}

function plan(root: string, base: string, flag: string): string[] {
  const run = spawnSync('sh', ['scripts/land-gate.sh', flag, base], {
    cwd: root,
    env: gitFreeEnv(),
    encoding: 'utf8',
    timeout: 60_000,
  });
  expect(run.status).toBe(0);
  return run.stdout.split('\n').filter(Boolean);
}

describe('the landing gate plans the vault lanes a landing touches', () => {
  it('runs the related Jest tests under the vault when app source changes', () => {
    const { root, base } = fixture();
    write(root, 'src/feature.ts', 'export const feature = 2;\n');

    const lanes = plan(root, base, '--list-lanes');

    expect(lanes).toContain('vault-jest');
    expect(lanes).toContain('vault-jest: VELOQ_VAULT=1 jest --findRelatedTests src/feature.ts');
  });

  it('runs the translation completeness suite when a locale bundle changes alone', () => {
    const { root, base } = fixture();
    write(root, 'src/i18n/locales/en-GB.json', '{"a":"one","b":"two"}\n');

    const lanes = plan(root, base, '--list-lanes');

    expect(lanes).toContain('vault-jest');
    expect(lanes).toContain(
      `vault-jest: VELOQ_VAULT=1 jest --findRelatedTests ${TRANSLATIONS_TEST}`
    );
  });

  it('scopes the Rust vault lane to the touched module and test binary', () => {
    const { root, base } = fixture();
    write(root, `${ENGINE}/src/routes/mod.rs`, 'pub fn route() {}\npub fn more() {}\n');
    write(root, `${ENGINE}/tests/journal_mode.rs`, 'fn t() {}\nfn u() {}\n');

    const lanes = plan(root, base, '--list-lanes');

    expect(lanes).toContain('vault-rust');
    const command = lanes.find((lane) => lane.startsWith('vault-rust: '));
    expect(command).toContain('--features synthetic,vault');
    expect(command).toContain('test(/routes::/)');
    expect(command).toContain('binary(journal_mode)');
  });

  it('names no binary for a changed test file that Cargo registers no target for', () => {
    const { root, base } = fixture();
    write(root, `${ENGINE}/tests/helper_only.rs`, 'fn t() {}\nfn u() {}\n');

    const lanes = plan(root, base, '--list-lanes');

    expect(lanes.filter((lane) => lane.startsWith('vault-rust'))).toEqual([]);
  });

  it('names the target that owns a changed file inside a test directory', () => {
    const { root, base } = fixture();
    write(root, `${ENGINE}/tests/grouped/part.rs`, 'fn t() {}\nfn u() {}\n');
    write(root, `${ENGINE}/tests/helper_only.rs`, 'fn t() {}\nfn u() {}\n');

    const command = plan(root, base, '--list-lanes').find((lane) =>
      lane.startsWith('vault-rust: ')
    );

    expect(command).toContain("-E 'binary(grouped)'");
  });

  it('plans no vault lane when neither source nor engine changes', () => {
    const { root, base } = fixture();
    write(root, 'README.txt', 'two\n');

    const lanes = plan(root, base, '--list-lanes');

    expect(lanes.filter((lane) => lane.startsWith('vault'))).toEqual([]);
  });
});
