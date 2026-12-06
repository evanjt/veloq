/**
 * Scenario: a job finishes and its slot tree keeps generated native output.
 * Expected behaviour: the cleanup removes `android/`, an installed
 * `node_modules` and Rust `target/` directories from a finished tree, leaves a
 * tree with a running process in it alone, and never touches a main checkout.
 */
import { spawn, spawnSync } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';

import { gitFreeEnv } from '../__shared__/gitFixture';

const script = path.join(__dirname, '../../../scripts/clean-job-tree.sh');

function git(cwd: string, ...args: string[]) {
  const r = spawnSync('git', ['-c', 'commit.gpgsign=false', ...args], {
    cwd,
    encoding: 'utf8',
    env: gitFreeEnv(),
  });
  if (r.status !== 0) throw new Error(r.stderr);
  return r.stdout.trim();
}

function fixture() {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'veloq-clean-')));
  const main = path.join(root, 'main');
  fs.mkdirSync(main);
  git(main, 'init', '-q', '-b', 'main');
  git(
    main,
    '-c',
    'user.name=t',
    '-c',
    'user.email=t@t',
    'commit',
    '-q',
    '--allow-empty',
    '-m',
    'x'
  );
  const tree = path.join(root, 'slot');
  git(main, 'worktree', 'add', '-q', tree, '-b', 'slot');
  for (const d of [
    'android/app/build',
    'node_modules/pkg',
    'target/debug',
    'modules/veloqrs/rust/target/x',
  ]) {
    fs.mkdirSync(path.join(tree, d), { recursive: true });
  }
  return { main, tree };
}

describe('clean-job-tree', () => {
  it('removes generated native output from a finished tree', () => {
    const { tree } = fixture();
    const r = spawnSync(script, [], { cwd: tree, encoding: 'utf8', env: gitFreeEnv() });
    expect(r.status).toBe(0);
    for (const d of ['android', 'node_modules', 'target', 'modules/veloqrs/rust/target']) {
      expect(fs.existsSync(path.join(tree, d))).toBe(false);
    }
    expect(fs.existsSync(path.join(tree, '.git'))).toBe(true);
  });

  it('leaves a tree with a running process in it alone', async () => {
    const { tree } = fixture();
    const running = spawn('sleep', ['30'], { cwd: path.join(tree, 'android'), env: gitFreeEnv() });
    try {
      const r = spawnSync(script, [], { cwd: tree, encoding: 'utf8', env: gitFreeEnv() });
      expect(r.status).toBe(0);
      expect(fs.existsSync(path.join(tree, 'android/app/build'))).toBe(true);
      expect(fs.existsSync(path.join(tree, 'target'))).toBe(true);
    } finally {
      running.kill();
    }
  });

  it('does not remove a symlinked node_modules target, only the link', () => {
    const { tree } = fixture();
    fs.rmSync(path.join(tree, 'node_modules'), { recursive: true });
    const shared = fs.mkdtempSync(path.join(os.tmpdir(), 'veloq-shared-'));
    fs.mkdirSync(path.join(shared, 'pkg'));
    fs.symlinkSync(shared, path.join(tree, 'node_modules'));
    spawnSync(script, [], { cwd: tree, env: gitFreeEnv() });
    expect(fs.existsSync(path.join(shared, 'pkg'))).toBe(true);
  });

  it('refuses a main checkout', () => {
    const { main } = fixture();
    fs.mkdirSync(path.join(main, 'target'));
    const r = spawnSync(script, [], { cwd: main, encoding: 'utf8', env: gitFreeEnv() });
    expect(r.status).not.toBe(0);
    expect(fs.existsSync(path.join(main, 'target'))).toBe(true);
  });
});
