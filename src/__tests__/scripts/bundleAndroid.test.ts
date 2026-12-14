import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import fs from 'fs';
import os from 'os';
import path from 'path';

const SCRIPT = join(__dirname, '../../../scripts/bundle-android.mjs');

const roots: string[] = [];

function tree(git: 'file' | 'directory'): string {
  const root = mkdtempSync(join(tmpdir(), 'bundle-android-'));
  roots.push(root);
  if (git === 'file') {
    writeFileSync(join(root, '.git'), 'gitdir: /elsewhere/.git/worktrees/x\n');
  } else {
    mkdirSync(join(root, '.git'));
  }
  return root;
}

const argsIn = (root: string) =>
  execFileSync('node', [SCRIPT, '--print-args'], {
    cwd: root,
    env: { ...process.env, NODE_ENV: 'production' },
    encoding: 'utf8',
  }).trim();

const projectRoot = path.join(__dirname, '../../..');

describe('bundleAndroidArgs', () => {
  /**
   * Scenario: a release bundle is embedded from a worktree. Metro's cache is
   * shared by every checkout on the machine, and the worktree's installation may
   * be links into another checkout.
   *
   * Expected behaviour: the embed command keeps the cache, whose identity is per
   * checkout, and refuses to start from a tree whose installation is another
   * checkout's.
   */

  afterAll(() => {
    for (const root of roots) rmSync(root, { recursive: true, force: true });
  });

  it('embeds a development bundle only when the gallery build asks for one', () => {
    const argsWith = (extra: Record<string, string>) =>
      execFileSync('node', [SCRIPT, '--print-args'], {
        cwd: tree('directory'),
        env: { ...process.env, NODE_ENV: 'production', ...extra },
        encoding: 'utf8',
      }).trim();
    expect(argsWith({ VELOQ_BUNDLE_DEV: '' })).toContain('--dev false');
    expect(argsWith({ VELOQ_BUNDLE_DEV: '1' })).toContain('--dev true');
  });

  vaultIt('keeps the metro cache in a worktree and in the main checkout', () => {
    for (const git of ['file', 'directory'] as const) {
      expect(argsIn(tree(git))).not.toContain('--reset-cache');
    }
  });

  vaultIt('writes where the Android build reads, either way', () => {
    for (const git of ['file', 'directory'] as const) {
      expect(argsIn(tree(git))).toContain(
        '--bundle-output android/app/src/main/assets/index.android.bundle'
      );
    }
  });

  it('refuses to bundle from a tree whose installation is another checkout', () => {
    const root = tree('file');
    const elsewhere = mkdtempSync(join(tmpdir(), 'bundle-android-main-'));
    roots.push(elsewhere);
    mkdirSync(join(elsewhere, 'node_modules'));
    symlinkSync(join(elsewhere, 'node_modules'), join(root, 'node_modules'));

    const run = spawnSync('node', [SCRIPT], {
      cwd: root,
      env: { ...process.env, NODE_ENV: 'production' },
      encoding: 'utf8',
    });

    expect(run.status).toBe(1);
    expect(run.stderr).toContain('npm run setup:native');
    expect(existsSync(join(root, 'android'))).toBe(false);
  });

  it('rejects a release bundle under a non-production NODE_ENV', () => {
    const run = spawnSync('node', [SCRIPT, '--print-args'], {
      cwd: tree('file'),
      env: { ...process.env, NODE_ENV: 'development' },
      encoding: 'utf8',
    });
    expect(run.status).toBe(1);
    expect(run.stderr).toContain('NODE_ENV=production');
  });
});

vaultDescribe('bundleAndroidSpawn', () => {
  /**
   * Scenario: a spawn that never starts answers a null status with the reason in
   * `error`, and `stdio: 'inherit'` prints nothing, because there was no child
   * to inherit anything. `process.exit(status ?? 1)` then ends the run with a
   * bare 1 and no account of itself.
   *
   * Expected behaviour: every spawn in a script an operator waits on reports
   * why it could not start. The bundle step sits behind a thirteen-minute wait
   * for the Android lock, and the harness behind a device one, so a silent exit
   * there costs the wait as well as the run.
   */

  describe('a spawn that cannot start says so', () => {
    it('exits non-zero and names the signal when npx is killed', () => {
      const bin = fs.mkdtempSync(path.join(os.tmpdir(), 'fake-npx-'));
      fs.writeFileSync(path.join(bin, 'npx'), '#!/bin/sh\nkill -9 $$\n', { mode: 0o755 });
      // A tree the bundle step accepts, so it reaches npx wherever this suite runs.
      const tree = path.join(bin, 'tree');
      fs.mkdirSync(path.join(tree, 'modules', 'veloqrs'), { recursive: true });
      fs.mkdirSync(path.join(tree, 'src', 'app'), { recursive: true });
      fs.mkdirSync(path.join(tree, 'node_modules'));
      fs.symlinkSync(
        path.join(tree, 'modules', 'veloqrs'),
        path.join(tree, 'node_modules', 'veloqrs')
      );
      try {
        let status: number | null = 0;
        let stderr = '';
        try {
          execFileSync('node', [path.join(projectRoot, 'scripts/bundle-android.mjs')], {
            cwd: tree,
            env: { ...process.env, PATH: `${bin}:${process.env.PATH}`, NODE_ENV: 'production' },
            stdio: 'pipe',
          });
        } catch (e) {
          const err = e as { status: number | null; stderr: Buffer };
          status = err.status;
          stderr = err.stderr.toString();
        }
        expect(status).not.toBe(0);
        expect(stderr).toContain('SIGKILL');
      } finally {
        fs.rmSync(bin, { recursive: true, force: true });
      }
    });
  });
});
