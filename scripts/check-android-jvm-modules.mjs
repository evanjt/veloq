#!/usr/bin/env node
// An Android module's JVM tests run only where a Gradle task names them. The
// CI step that runs the module tests and the `test:android:unit` script each
// keep their own list, and a module added with tracked tests under
// `android/src/test` is in neither list until someone remembers it. Its tests
// then run nowhere, and nothing fails.
//
// The tree is the owner of the fact: a module has JVM tests when its
// `modules/<name>/android/src/test` holds tracked files. This guard requires
// both lists to name every such module, and names each one that is missing.
// A module with no tracked JVM tests is not required in either list.
//
// Usage: node scripts/check-android-jvm-modules.mjs [--root DIR]

import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { gitFreeEnv } from './lib/indexedSources.mjs';

const rootFlag = process.argv.indexOf('--root');
const root = rootFlag === -1 ? process.cwd() : process.argv[rootFlag + 1];

const CI_WORKFLOW = '.github/workflows/build-android.yml';
const TEST_TASK = /:([\w-]+):testDebugUnitTest\b/g;
const JVM_TEST_FILE = /^modules\/([^/]+)\/android\/src\/test\//;

// `ls-files -z` names each tracked path, so an untracked test file on disk is not counted.
const listing = execFileSync('git', ['ls-files', '-z', '--', 'modules'], {
  cwd: root,
  env: gitFreeEnv(),
  encoding: 'utf8',
  maxBuffer: 256 * 1024 * 1024,
});

const modules = new Set();
for (const file of listing.split('\0')) {
  const match = JVM_TEST_FILE.exec(file);
  if (match) modules.add(match[1]);
}

if (modules.size === 0) {
  console.error(
    'No tracked files under modules/*/android/src/test: the JVM module guard has nothing to check.'
  );
  process.exit(1);
}

const tasksIn = (text) => new Set([...text.matchAll(TEST_TASK)].map((m) => m[1]));

const ciTasks = tasksIn(readFileSync(join(root, CI_WORKFLOW), 'utf8'));
const packageScript = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).scripts?.[
  'test:android:unit'
];
const scriptTasks = tasksIn(packageScript ?? '');

const lists = [
  { name: CI_WORKFLOW, tasks: ciTasks },
  { name: 'package.json test:android:unit', tasks: scriptTasks },
];

const failures = [];
for (const name of [...modules].sort()) {
  for (const { name: where, tasks } of lists) {
    if (!tasks.has(name)) failures.push(`${name}  not run by ${where}`);
  }
}

if (failures.length > 0) {
  console.error(
    `${failures.length} module JVM test run(s) missing: a module with tracked tests under android/src/test is not in every list.`
  );
  console.error('');
  for (const line of failures) console.error(`  ${line}`);
  console.error('');
  console.error('Add a `:<module>:testDebugUnitTest` task to each list named above.');
  process.exit(1);
}
