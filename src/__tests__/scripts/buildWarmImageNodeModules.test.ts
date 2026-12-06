/**
 * Scenario: a warm image is built from a tree with no `node_modules`. The
 * source fingerprint counts a package that is not installed as native, so the
 * image is tagged with a hash that no job tree, which has its packages
 * installed, ever computes, and no job starts from it.
 *
 * Expected behaviour: `scripts/build-warm-image.sh` refuses such a tree, names
 * `npm ci --ignore-scripts` as the remedy, and calls docker not at all.
 */

import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { gitFreeEnv, initFixtureRepo, runGit } from '../__shared__/gitFixture';

const REPO = join(__dirname, '../../..');
const boxes: string[] = [];

afterAll(() => {
  for (const box of boxes) rmSync(box, { recursive: true, force: true });
});

function fixtureTree(): { root: string; bin: string; dockerLog: string } {
  const box = mkdtempSync(join(tmpdir(), 'warm-image-'));
  boxes.push(box);
  const root = join(box, 'tree');
  const bin = join(box, 'bin');
  const dockerLog = join(box, 'docker.log');
  mkdirSync(join(root, 'scripts'), { recursive: true });
  mkdirSync(bin);
  copyFileSync(
    join(REPO, 'scripts/build-warm-image.sh'),
    join(root, 'scripts/build-warm-image.sh')
  );
  writeFileSync(join(root, 'package.json'), '{"name":"fixture"}\n');
  writeFileSync(join(bin, 'docker'), `#!/bin/sh\necho "$@" >> "${dockerLog}"\nexit 1\n`);
  chmodSync(join(bin, 'docker'), 0o755);
  initFixtureRepo(root);
  runGit(['commit', '-q', '-m', 'fixture'], root);
  return { root, bin, dockerLog };
}

describe('build-warm-image.sh', () => {
  it('refuses a tree without node_modules before any docker call', () => {
    const { root, bin, dockerLog } = fixtureTree();
    const run = spawnSync('sh', ['scripts/build-warm-image.sh'], {
      cwd: root,
      encoding: 'utf8',
      env: { ...gitFreeEnv(), PATH: `${bin}:${process.env.PATH}` },
    });
    expect(run.status).not.toBe(0);
    expect(run.stderr).toContain('npm ci --ignore-scripts');
    expect(existsSync(dockerLog)).toBe(false);
  });
});
