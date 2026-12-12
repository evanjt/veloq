/**
 * Scenario: every Gradle entry reaches Gradle through one wrapper that pins
 * JAVA_HOME to the JDK the toolchain check names, whatever the caller exported.
 * Expected behaviour: Gradle sees that JDK, the steps run in order, and a
 * --before step runs after the tree check and before Gradle.
 *
 * Scenario: `veloq-display` holds two tracked JVM test files, and the CI step
 * that runs the Android module tests named six modules and left it out, so
 * its tests ran nowhere. `test:android:unit` named all seven, so a list drifted
 * from the tree without anything saying so.
 * Expected behaviour: the JVM module guard names every module with tracked files under
 * `android/src/test` that the CI Android unit-test step or `test:android:unit`
 * does not run, and passes when both lists cover the tree. A module with no
 * tracked JVM tests is not required in either list.
 */
import { spawnSync } from 'child_process';
import { gitFreeEnv, initFixtureRepo } from '../__shared__/gitFixture';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';

const projectRoot = path.join(__dirname, '../../..');

function fixture() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'veloq-android-gradle-'));
  const log = path.join(root, 'calls.log');
  const scripts = path.join(root, 'scripts');
  fs.mkdirSync(scripts);
  fs.mkdirSync(path.join(root, 'android'));
  fs.copyFileSync(
    path.join(projectRoot, 'scripts/android-gradle.sh'),
    path.join(scripts, 'android-gradle.sh')
  );
  fs.chmodSync(path.join(scripts, 'android-gradle.sh'), 0o755);
  const step = (name: string) =>
    fs.writeFileSync(
      path.join(scripts, name),
      `import fs from 'fs';\nfs.appendFileSync(${JSON.stringify(log)}, '${name}\\n');\n`
    );
  step('prepare-native.mjs');
  step('sync-android-widgets.mjs');
  step('check-native-tree.mjs');
  fs.writeFileSync(path.join(scripts, 'check-toolchain.mjs'), "console.log('/fake/jdk');\n");
  fs.writeFileSync(
    path.join(root, 'android/gradlew'),
    `#!/bin/sh\necho "gradlew $JAVA_HOME $*" >> "${log}"\n`,
    { mode: 0o755 }
  );
  const run = (args: string[], env: Record<string, string> = {}) => {
    const e = { ...process.env };
    delete e.JAVA_HOME;
    Object.assign(e, env);
    const result = spawnSync(path.join(scripts, 'android-gradle.sh'), args, {
      cwd: root,
      env: gitFreeEnv(e),
      encoding: 'utf8',
    });
    const calls = fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n') : [];
    return { status: result.status, stderr: result.stderr, calls };
  };
  return { run };
}

describe('android-gradle.sh', () => {
  it('runs Gradle under the toolchain JDK when JAVA_HOME is unset', () => {
    const { run } = fixture();
    const { status, calls } = run(['assembleDebug']);
    expect(status).toBe(0);
    expect(calls).toEqual([
      'prepare-native.mjs',
      'sync-android-widgets.mjs',
      'check-native-tree.mjs',
      'gradlew /fake/jdk assembleDebug',
    ]);
  });

  it('replaces a JAVA_HOME the caller exported', () => {
    const { run } = fixture();
    const { calls } = run(['assembleDebug'], { JAVA_HOME: '/other/jdk' });
    expect(calls[calls.length - 1]).toBe('gradlew /fake/jdk assembleDebug');
  });

  it('runs the --before step after the tree check and before Gradle, and passes every Gradle argument', () => {
    const { run } = fixture();
    const { calls } = run(['--before', 'echo bundle >> calls.log', ':app:test', '-Pabi=x86_64']);
    expect(calls.slice(-3)).toEqual([
      'check-native-tree.mjs',
      'bundle',
      'gradlew /fake/jdk :app:test -Pabi=x86_64',
    ]);
  });

  it('starts no Gradle when the --before step fails', () => {
    const { run } = fixture();
    const { status, calls } = run(['--before', 'exit 7', 'assembleDebug']);
    expect(status).not.toBe(0);
    expect(calls.some((c) => c.startsWith('gradlew'))).toBe(false);
  });
});

const ROOT = resolve(__dirname, '../../..');
const GUARD = join(ROOT, 'scripts/check-android-jvm-modules.mjs');

const CI = '.github/workflows/build-android.yml';

/** The Gradle task line for each module, as the CI step and the package script write it. */
function gradleTasks(modules: string[]): string {
  return modules.map((name) => `:${name}:testDebugUnitTest`).join(' ');
}

/**
 * A repository with a tracked `SomeTest.kt` under each of `testModules`, a CI step running
 * `ci` and a package script running `script`, plus any `extra` files.
 */
function fixtureRepo(
  testModules: string[],
  ci: string[],
  script: string[],
  extra: Record<string, string> = {}
): { dir: string; root: string } {
  const dir = mkdtempSync(join(tmpdir(), 'android-jvm-modules-'));
  const root = join(dir, 'repo');
  mkdirSync(root);
  const files: Record<string, string> = {
    'package.json': JSON.stringify({
      scripts: {
        'test:android:unit': `./scripts/android-gradle.sh ${gradleTasks(script)} -PreactNativeArchitectures=arm64-v8a`,
      },
    }),
    [CI]: `cd android && ./gradlew ${gradleTasks(ci)} \\\n  --build-cache --no-daemon\n`,
    ...extra,
  };
  for (const name of testModules) {
    files[`modules/${name}/android/src/test/java/com/veloq/${name}/SomeTest.kt`] =
      'class SomeTest\n';
  }
  for (const [rel, body] of Object.entries(files)) {
    const full = join(root, rel);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, body);
  }
  initFixtureRepo(root);
  return { dir, root };
}

function guardIn(root: string): { status: number; output: string } {
  const r = spawnSync('node', [GUARD, '--root', root], {
    cwd: root,
    encoding: 'utf8',
    env: gitFreeEnv(),
  });
  return { status: r.status ?? -1, output: `${r.stdout}${r.stderr}` };
}

/** Runs the guard over a fixture and removes it afterwards. */
function judge(
  testModules: string[],
  ci: string[],
  script: string[],
  extra?: Record<string, string>
): { status: number; output: string } {
  const { dir, root } = fixtureRepo(testModules, ci, script, extra);
  try {
    return guardIn(root);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe('the Android JVM module guard', () => {
  it('passes when CI and the package script both run every module with tracked JVM tests', () => {
    expect(
      judge(
        ['veloq-display', 'veloq-focus'],
        ['veloq-display', 'veloq-focus'],
        ['veloq-display', 'veloq-focus']
      )
    ).toMatchObject({ status: 0 });
  });

  it('names a module whose JVM tests the CI step never runs', () => {
    const { status, output } = judge(
      ['veloq-display', 'veloq-focus'],
      ['veloq-focus'],
      ['veloq-display', 'veloq-focus']
    );
    expect(status).toBe(1);
    expect(output).toContain('veloq-display');
    expect(output).toContain(CI);
  });

  it('names a module the package script does not run', () => {
    const { status, output } = judge(
      ['veloq-display', 'veloq-focus'],
      ['veloq-display', 'veloq-focus'],
      ['veloq-display']
    );
    expect(status).toBe(1);
    expect(output).toContain('veloq-focus');
    expect(output).toContain('package.json');
  });

  it('names every missing module, not only the first', () => {
    const { status, output } = judge(['veloq-display', 'veloq-focus', 'veloq-memory'], [], []);
    expect(status).toBe(1);
    expect(output).toContain('veloq-display');
    expect(output).toContain('veloq-focus');
    expect(output).toContain('veloq-memory');
  });

  it('does not require a module that tracks no JVM tests', () => {
    expect(
      judge(['veloq-focus'], ['veloq-focus'], ['veloq-focus'], {
        'modules/veloq-widget/android/src/main/java/com/veloq/widget/Widget.kt': 'class Widget\n',
      })
    ).toMatchObject({ status: 0 });
  });

  it('refuses a tree with no tracked JVM tests rather than passing with nothing to check', () => {
    expect(judge([], [], [])).toMatchObject({ status: 1 });
  });
});
