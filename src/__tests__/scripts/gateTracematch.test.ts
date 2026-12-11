/**
 * Scenario: the gate runs in a worktree whose engine submodule directory is empty.
 * Expected behaviour: `scripts/gate-tracematch.sh` gives the tree the pinned commit from the main
 * checkout's copy before any lane runs. When it cannot, it exits 75 and names the submodule as the
 * reason, so the gate's own fault is not read as a failing test.
 */

import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';

import { gitFreeEnv, runGit } from '../__shared__/gitFixture';

const ROOT = resolve(__dirname, '../../..');
const ENGINE = 'modules/veloqrs/rust/tracematch';
const roots: string[] = [];

afterAll(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
});

function write(root: string, path: string, text: string, mode = 0o644): void {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), text);
  chmodSync(join(root, path), mode);
}

/** A main checkout with a cloned engine, and a linked worktree with the engine directory empty. */
function trees(mainHoldsEngine: boolean): { tree: string; pin: string } {
  const box = mkdtempSync(join(tmpdir(), 'gate-tracematch-'));
  roots.push(box);
  const main = join(box, 'main');
  const engine = join(main, ENGINE);
  mkdirSync(engine, { recursive: true });
  if (mainHoldsEngine) {
    runGit(['init', '-q', '-b', 'main'], engine);
    write(engine, 'Cargo.toml', '[workspace]\n');
    runGit(['add', '-A'], engine);
    runGit(['commit', '-q', '-m', 'engine'], engine);
  }
  const pin = mainHoldsEngine
    ? runGit(['rev-parse', 'HEAD'], engine).trim()
    : '1234567890123456789012345678901234567890';
  for (const script of ['gate-tracematch.sh', 'provision-landing-tree.sh']) {
    write(main, `scripts/${script}`, readFileSync(join(ROOT, 'scripts', script), 'utf8'), 0o755);
  }
  write(
    main,
    '.gitmodules',
    `[submodule "${ENGINE}"]\n\tpath = ${ENGINE}\n\turl = git@example.invalid:engine.git\n`
  );
  write(main, 'README.md', 'x\n');
  runGit(['init', '-q', '-b', 'main'], main);
  runGit(['add', 'README.md', 'scripts', '.gitmodules'], main);
  runGit(['update-index', '--add', '--cacheinfo', `160000,${pin},${ENGINE}`], main);
  runGit(['commit', '-q', '-m', 'Base'], main);
  const tree = join(box, 'tree');
  runGit(['worktree', 'add', '-q', '-b', 'job', tree], main);
  mkdirSync(join(tree, ENGINE), { recursive: true });
  return { tree, pin };
}

function run(tree: string) {
  return spawnSync('sh', ['scripts/gate-tracematch.sh'], {
    cwd: tree,
    env: gitFreeEnv(),
    encoding: 'utf8',
    timeout: 60_000,
  });
}

describe('gate gives the tree the engine submodule before its lanes', () => {
  it('checks the empty directory out at the pin from the main checkout', () => {
    const { tree, pin } = trees(true);
    const result = run(tree);
    expect(result.status).toBe(0);
    expect(runGit(['rev-parse', 'HEAD'], join(tree, ENGINE)).trim()).toBe(pin);
    expect(readFileSync(join(tree, ENGINE, 'Cargo.toml'), 'utf8')).toContain('[workspace]');
  });

  it('exits 75 naming the submodule when no clone holds the pin', () => {
    const { tree } = trees(false);
    const result = run(tree);
    expect(result.status).toBe(75);
    expect(`${result.stdout}${result.stderr}`).toMatch(/gate: .*tracematch|gate: .*submodule/);
  });
});
