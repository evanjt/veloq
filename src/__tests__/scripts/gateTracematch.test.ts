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

function run(tree: string, job = false) {
  return spawnSync('sh', ['scripts/gate-tracematch.sh'], {
    cwd: tree,
    env: job ? { ...gitFreeEnv(), VELOQ_JOB_GATE: '1' } : gitFreeEnv(),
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

  /** The tree's engine submodule as its own clone at the pin, as a job's tree holds it. */
  function cloneEngine(tree: string, pin: string): string {
    const sub = join(tree, ENGINE);
    const main = join(dirname(tree), 'main', ENGINE);
    rmSync(sub, { recursive: true, force: true });
    runGit(['clone', '-q', '--no-checkout', main, sub], dirname(tree));
    runGit(['checkout', '-q', '--detach', pin], sub);
    return sub;
  }

  it('in a job leaves a pin moved to a new engine commit, staged in the parent', () => {
    const { tree, pin } = trees(true);
    const sub = cloneEngine(tree, pin);
    write(sub, 'extra.rs', 'fn extra() {}\n');
    runGit(['add', '-A'], sub);
    runGit(
      ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', 'commit', '-q', '-m', 'more'],
      sub
    );
    const moved = runGit(['rev-parse', 'HEAD'], sub).trim();
    runGit(['add', ENGINE], tree);

    expect(run(tree, true).status).toBe(0);
    expect(runGit(['rev-parse', 'HEAD'], sub).trim()).toBe(moved);
    expect(runGit(['ls-files', '-s', ENGINE], tree)).toContain(moved);
  });

  it('in a job leaves uncommitted engine edits, tracked and untracked, as they are', () => {
    const { tree, pin } = trees(true);
    const sub = cloneEngine(tree, pin);
    write(sub, 'Cargo.toml', '[workspace]\n# edited\n');
    write(sub, 'new.rs', 'fn fresh() {}\n');

    expect(run(tree, true).status).toBe(0);
    expect(readFileSync(join(sub, 'Cargo.toml'), 'utf8')).toBe('[workspace]\n# edited\n');
    expect(readFileSync(join(sub, 'new.rs'), 'utf8')).toBe('fn fresh() {}\n');
  });

  it('in a job still fills an empty engine directory at the pin', () => {
    const { tree, pin } = trees(true);
    expect(run(tree, true).status).toBe(0);
    expect(runGit(['rev-parse', 'HEAD'], join(tree, ENGINE)).trim()).toBe(pin);
  });

  it('finds a replayed engine commit held only by another worktree of the main checkout', () => {
    const { tree, pin } = trees(true);
    const box = dirname(tree);
    const batch = join(box, 'batch');
    runGit(['worktree', 'add', '-q', '--detach', batch], join(box, 'main'));
    const sub = join(batch, ENGINE);
    rmSync(sub, { recursive: true, force: true });
    runGit(['clone', '-q', '--no-checkout', join(box, 'main', ENGINE), sub], box);
    runGit(['checkout', '-q', '--detach', pin], sub);
    write(sub, 'replayed.rs', 'fn replayed() {}\n');
    runGit(['add', '-A'], sub);
    runGit(
      ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', 'commit', '-q', '-m', 'replay'],
      sub
    );
    const replayed = runGit(['rev-parse', 'HEAD'], sub).trim();
    runGit(['update-index', '--cacheinfo', `160000,${replayed},${ENGINE}`], tree);
    runGit(
      ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', 'commit', '-q', '-m', 'Pin'],
      tree
    );

    const result = run(tree);
    expect(result.status).toBe(0);
    expect(runGit(['rev-parse', 'HEAD'], join(tree, ENGINE)).trim()).toBe(replayed);
  });

  it('outside a job puts a moved or dirty engine back at the pin, clean', () => {
    const { tree, pin } = trees(true);
    const sub = cloneEngine(tree, pin);
    write(sub, 'extra.rs', 'fn extra() {}\n');
    runGit(['add', '-A'], sub);
    runGit(
      ['-c', 'user.name=t', '-c', 'user.email=t@example.invalid', 'commit', '-q', '-m', 'more'],
      sub
    );
    write(sub, 'Cargo.toml', '[workspace]\n# edited\n');
    write(sub, 'new.rs', 'fn fresh() {}\n');

    expect(run(tree).status).toBe(0);
    expect(runGit(['rev-parse', 'HEAD'], sub).trim()).toBe(pin);
    expect(runGit(['status', '--porcelain'], sub).trim()).toBe('');
  });
});
