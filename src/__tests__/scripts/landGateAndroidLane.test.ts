/**
 * Scenario: a landing touches a module's Android project, so the gate runs the android-jvm lane in
 * a job tree whose shell exports neither ANDROID_HOME nor a JDK. The lane regenerated the tree's
 * android/ first, and Gradle then failed on the default JDK and on `SDK location not found`.
 * Expected behaviour: the lane refuses before it generates anything, and its failure names
 * ANDROID_HOME, the variable that is missing.
 */

import { spawnSync } from 'node:child_process';
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';

import { gitFreeEnv, runGit } from '../__shared__/gitFixture';

const ROOT = resolve(__dirname, '../../..');
const roots: string[] = [];

afterAll(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
});

function write(root: string, path: string, text: string, mode?: number): void {
  mkdirSync(dirname(join(root, path)), { recursive: true });
  writeFileSync(join(root, path), text);
  if (mode !== undefined) chmodSync(join(root, path), mode);
}

/** A repository holding the real gate and android lane, and a landing that touches a module's Android project. */
function fixture(): string {
  const root = mkdtempSync(join(tmpdir(), 'land-gate-android-'));
  roots.push(root);
  for (const script of [
    'land-gate.sh',
    'bounded-step.sh',
    'check-android-jvm.sh',
    'check-toolchain.mjs',
    'stage-job-work.sh',
    'with-android-build-lock.sh',
  ]) {
    write(root, `scripts/${script}`, readScript(script), 0o755);
  }
  write(root, 'scripts/provision-job-tree.sh', '#!/bin/sh\nexit 0\n', 0o755);
  write(root, 'modules/veloqrs/rust/tracematch/Cargo.toml', '');
  write(root, 'node_modules/.bin/tsc', '#!/bin/sh\nexit 0\n', 0o755);
  write(root, 'modules/probe/android/build.gradle', '// base\n');
  runGit(['init', '-q', '-b', 'main'], root);
  runGit(['add', '-A'], root);
  runGit(['commit', '-q', '-m', 'Base'], root);
  runGit(['checkout', '-q', '-b', 'job'], root);
  write(root, 'modules/probe/android/build.gradle', '// changed\n');
  return root;
}

function readScript(name: string): string {
  return readFileSync(join(ROOT, 'scripts', name), 'utf8');
}

/** The gate run from a shell with no Android SDK and no JDK, and no home holding either. */
function gate(root: string): { status: number | null; output: string } {
  const home = mkdtempSync(join(tmpdir(), 'land-gate-home-'));
  roots.push(home);
  const env = gitFreeEnv();
  delete env.ANDROID_HOME;
  delete env.ANDROID_SDK_ROOT;
  delete env.JAVA_HOME;
  const run = spawnSync('sh', ['scripts/land-gate.sh'], {
    cwd: root,
    // `env` is gitFreeEnv() with the Android SDK and the JDK taken out.
    env: { ...env, PATH: process.env.PATH ?? '', HOME: home },
    encoding: 'utf8',
    timeout: 120_000,
  });
  return { status: run.status, output: `${run.stdout}${run.stderr}` };
}

describe('land gate android lane without an Android SDK', () => {
  it('names ANDROID_HOME and generates nothing when the lane runs without it', () => {
    const root = fixture();
    const { status, output } = gate(root);
    expect(status).not.toBe(0);
    expect(output).toContain('--- gate: android-jvm failed');
    expect(output).toContain('ANDROID_HOME is not set');
    expect(output).not.toContain('SDK location not found');
    expect(existsSync(join(root, 'android'))).toBe(false);
  }, 120_000);
});
